# Orchestration Details

Operational details the main agent needs while running a plan-execution cohort: conflict-graph dispatch (no hard caps), branch-derived runtime resources, the merge train, findings-log format, recovery patterns.

## Cohort dispatch — disjoint-set conflict check (no hard caps)

There is no global "max N concurrent" cap. The orchestrator reasons per-cohort using the cards' `Files (predicted)` lists:

**Maintain an in-flight set** = union of `Files (predicted)` from every currently-dispatched subagent.

**For each candidate task in the current wave's `∥` group:**

| Candidate's Files (predicted) | Action |
|---|---|
| Disjoint from in-flight set | Dispatch — add to in-flight |
| Overlaps in-flight set | Wait one cohort, re-check |
| Empty (scaffolder didn't predict) | Serialize — wait for in-flight to drain, then dispatch alone |

When a subagent reports back, remove its Files set from in-flight and re-evaluate waiting candidates.

**Why no hard cap:** the old "cap at 3 for shared-state e2e" rule overcorrects. Per-worktree isolation + branch-derived ports/schemas (next section) eliminate the shared-state collisions the cap was protecting against. What remains — actual file conflicts on overlapping source — is answered exactly by the disjoint-set check.

**When in doubt about a card's Files prediction:** the executing agent records actuals in `Files (actual)` at end of task. If predictions are systematically wrong (e.g., agents touch files the scaffolder never listed), that's a signal to dispatch a card-fixer subagent — not a reason to add concurrency caps.

**Prefer larger tasks first within a wave.** They take longer; quick-wins fill remaining capacity as they finish. Read `Estimate: q | s | wall-clock` from each card; dispatch `wall-clock` and `s` before `q` when conflict-disjoint.

## Derived runtime resources (per branch, no coordination)

Every subagent derives its runtime handles from its own branch name. The orchestrator does NOT allocate ports, schemas, or container names. Determinism replaces coordination — same branch → same handles on re-run; different branches → guaranteed-different handles concurrently.

### Standard derivation (universal)

The subagent runs this at Step 1 of its lifecycle (see `subagent-prompt.md`):

```bash
BRANCH=$(git rev-parse --abbrev-ref HEAD)
BRANCH_SLOT=$(printf '%s' "$BRANCH" | shasum | cut -c1-8 | python3 -c 'import sys; print(int(sys.stdin.read().strip(), 16) % 100)')

export PORT=$((3000 + BRANCH_SLOT))          # 3000..3099 per branch
export DB_SCHEMA="t_$(printf '%s' "$BRANCH" | tr -c 'a-zA-Z0-9_' '_' | cut -c1-40)"
export CONTAINER_NAME="$DB_SCHEMA"
```

### Per-stack mapping

| Stack | Port use | DB isolation | Cleanup |
|---|---|---|---|
| Next.js / SvelteKit / Astro dev server | `PORT=$PORT pnpm dev` | n/a (frontend-only worktree) | Kill only the PID started by this subagent |
| Postgres (local instance, shared) | n/a | `CREATE SCHEMA $DB_SCHEMA; SET search_path=$DB_SCHEMA` | `DROP SCHEMA $DB_SCHEMA CASCADE` at end |
| Postgres (per-agent Docker) | `-p $PORT:5432` | per-container — schema is `public` | `docker rm $CONTAINER_NAME` at end |
| Supabase (local) | `supabase start --workdir <worktree>` — each gets its own ports via local config | per-worktree CLI state | `supabase stop --workdir <worktree>` |
| Supabase (cloud, branched) | n/a | `supabase branches create $DB_SCHEMA` → CI uses the branch DB URL | `supabase branches delete $DB_SCHEMA` |
| Mongo (per-agent Docker) | `-p $PORT:27017` | per-container database `$DB_SCHEMA` | `docker rm $CONTAINER_NAME` at end |
| Redis (per-agent Docker) | `-p $PORT:6379` | per-container, or `SELECT $((BRANCH_SLOT % 16))` for db index on shared instance | `docker rm $CONTAINER_NAME` or `FLUSHDB` |
| Playwright (shared browser) | n/a | per-worktree `playwright/.cache` (worktrees don't share gitignored dirs) | none |

The scaffolder does NOT need to know this mapping — it's purely runtime, and the subagent picks the right command from its project's `CLAUDE.md` plus the derivation above.

**Cleanup discipline:** every subagent that started a process or container MUST tear it down on exit (success or failure). Use the specific PID / `$CONTAINER_NAME` — never broad-kill (`pkill -f "next dev"`, `docker rm $(docker ps -q)`). Broad-kill wipes sibling subagents' work.

## Merge train — orchestrator-owned

After Step 6 of `05-plan-executor/SKILL.md` (collect reports), the orchestrator runs the merge train. Subagents have all stopped at `gh pr create`; the orchestrator picks up.

### Per-PR flow

1. **Sort cohort's ready PRs by Waves dependency order.** Parallel-group PRs can merge in any order; sequenced (`→`) PRs merge left-to-right. Cross-wave: never merge a W(N+1) PR before W(N) is fully `[x]`.
2. **For each PR:**
   ```bash
   gh pr merge --auto --squash --delete-branch <pr-url>
   ```
   `--auto` defers the actual merge to GitHub — it waits for required checks before landing. The orchestrator does NOT poll with `--watch` (burns context). Use `gh pr view <pr> --json mergedAt,state` to confirm landing only for PRs whose merge blocks a downstream `→` dependent dispatch.
3. **Cleanup on confirmed merge:**
   ```bash
   git worktree remove ../<repo>-<plan-slug>-<task-id>
   ```
   Subagents do NOT remove worktrees anymore — orchestrator does it after `gh pr view` reports `state: MERGED`.
4. **Promote status `[t]` → `[x]`** in the plan file once cleanup is done.

### Failure handling

| Failure | Cause | Orchestrator action |
|---|---|---|
| `gh pr merge` returns "merge conflict" | Branch out of date | Dispatch rebase-only micro-subagent (see Recovery Patterns); retry merge |
| `gh pr merge` returns "required check failing" | CI saw something broken | **Halt cohort dispatch and merge train.** Surface to user. Do NOT blindly retry. |
| `gh pr merge` returns "branch protection" / "review required" | Repo policy requires human approval | Mark `pr_state: needs_human_review`; surface to user; skip in merge train |
| Earlier merge passed but next merge fails because `main` is broken | An earlier PR introduced regression | Halt all dispatch + merge train; investigate. This is the integration gate subagent self-merge could not provide. |

### Why the orchestrator owns merge

| Concern | Subagent self-merge | Orchestrator merge train |
|---|---|---|
| CI gating | Races past CI between `gh pr create` and `gh pr merge` | `--auto` waits for required checks |
| Merge ordering | None — first-to-finish lands first | Dependency-graph ordered |
| Rebase coordination | 20 agents force-pushing simultaneously | Sequenced rebases via micro-subagent |
| Atomicity on broken main | PRs 8-20 still land against broken base | Halt-on-failure stops the cascade |
| Uniform merge policy | Different prompts → different flags | Applied once, centrally |

## Findings-Log Format

Append to `.ai/agent-logs/findings-<YYYY-MM-DD>-<plan-slug>.md` (or repo-root `agent-logs/...` if no `.ai/`). Create the directory if missing. **Only the main agent writes here.**

Audience: the human operator reading tomorrow morning, not future agents. Be terse and decision-grade.

### Per-cohort entry

```markdown
## <ISO-8601 timestamp> — cohort <W?>.<n> (tasks: 4.1, 4.6, 4.8) — plan: <plan-slug>

**What shipped:** <1–2 sentences per task — what now works end-to-end>

**Merge train:** <PRs merged / blocked / rebased; surface anything that needed human action>

**Key findings:**
- <gotcha / hidden constraint / surprising dependency>
- <library quirk, env issue, flaky test root cause>
- <decision I made without asking — trade-off taken and why>
- <something the human should verify manually before trusting>

**Cross-task signals:** <things that affect later waves — e.g. "4.1 `VideoPlayer` wrapper now authoritative; 5.2 must reuse"; "none" if strictly local>

**Risks / open questions:** <what I'm worried about, what I skipped, what needs human input>

**Progress:** <e.g., "W3 complete; W4 starts next" — one line>
```

### Final session summary (after the queue is exhausted)

```markdown
## <ISO-8601 timestamp> — session summary

**Waves completed:** W1, W2, W3, W4
**Tasks closed (`[x]`):** 4.1, 4.6, 4.8, 5.1, 5.2, …
**Tasks skipped (with justification):**
- 9.3 — human go/no-go checkpoint, deferred per plan exemption list
- 9.4 — pilot onboarding, requires real users

**Merge train health:** <e.g., "30/30 PRs landed via --auto; 2 needed rebase micro-subagent; 0 halts">
**Top cross-task patterns observed:** <2–3 bullets the human should know about going forward>
**Outstanding risks:** <2–3 bullets>
```

### Commit policy for the log

Commit findings logs directly on the integration branch (no PR — they're a main-agent log, not product code). Use a terse commit message:

```
chore(agent-log): cohort <W>.<n> — <plan-slug>
```

If the project requires PRs even for non-code commits, follow that convention instead — but optimize for not blocking the next cohort behind a PR review.

## Resource-Conflict Quick Reference

Per-worktree isolation + branch-derived runtime resources eliminate most classic conflicts. The table below documents the remaining ones and the mitigation.

| Resource | Conflict risk | Mitigation |
|---|---|---|
| Source files in overlapping cards | True merge conflict on the same lines | Disjoint-set check at dispatch (Step 4) — never co-dispatch overlapping cards |
| Single local DB instance (Postgres, Mongo, MySQL) — shared | DB resets wipe sibling workers | Use branch-derived `$DB_SCHEMA` — no shared schema, no shared reset |
| Single local DB instance — per-agent containers preferred | None if each agent has its own container | `docker run --name $CONTAINER_NAME -p $PORT:5432 ...` |
| Dev server | Port collision on default port | `PORT=$PORT pnpm dev` — derived from branch |
| Browser test runner caches | Cache collisions | Each worktree has its own `node_modules` → its own cache. No issue. |
| Integration branch HEAD (`main`) | Advances on each merge | Merge train rebases via micro-subagent on conflict |
| Plan file inline statuses | Multiple subagents updating different rows | Each subagent updates only its own row. Merge conflicts here = card-fixer needed |
| Docker containers | Sibling agents' containers | Never broad-kill (`docker rm $(...)`). Target only `$CONTAINER_NAME`. |
| Per-worktree gitignored env files | Don't carry across worktrees | Subagent re-creates them in step 2 of its lifecycle |
| External API quotas (3rd-party SaaS) | Two agents hitting the same rate limit | Mock at the API boundary in integration tests; reserve real-API calls for serialized e2e |

## Recovery Patterns

### Subagent reports `blocked` on a prereq

1. Note the prereq task id from the report.
2. Check whether the prereq is in the queue. If yes, dispatch it next (or alongside, if conflict-disjoint). If no, ask the user where it stands.
3. After the prereq merges via the merge train, re-dispatch the blocked task with a fresh worktree.

### Subagent reports `failed` on a task bug

1. Read the `issues` block — what specifically broke?
2. Re-dispatch with a pointer to the failure: "Task 4.6 failed last attempt because `<X>`. Investigate why and fix it." Don't blindly re-run the same prompt.
3. If the second attempt also fails, escalate: report to the user with both subagent reports and ask for guidance.

### Subagent reports `failed` on a genuinely impossible requirement

1. Confirm by reading the task card / plan row — is the requirement genuinely impossible, or is the subagent giving up too early?
2. If genuinely impossible: skip with written justification in the task card / plan row. Mark status as deferred/skipped per the plan's grammar.
3. If subagent gave up too early: re-dispatch with explicit pushback ("the requirement is X; here's why your last attempt didn't satisfy it; try approach Y").

### Subagent reports `pr_state: needs_rebase`

Two options, in order of preference:

1. **Self-rebase** — if the subagent is still mid-context and just hit a push race, let it rebase + force-push itself in the same dispatch. It's already loaded; cheaper than respawning.
2. **Rebase-only micro-subagent** — if the original subagent has exited, dispatch a fresh micro-subagent (optional-worktree class per `SKILL.md:42`) with this prompt:

```
You are a rebase-only micro-subagent. ONE job:

1. cd ../<repo>-<plan-slug>-<task-id>
2. git fetch origin
3. git rebase origin/main
4. If conflicts: resolve them (the conflicts are on <files-from-orchestrator>); do NOT add new logic
5. git push --force-with-lease
6. Report: rebased: yes | rebased: failed_<reason>

You do NOT run tests. You do NOT touch source beyond conflict resolution.
You do NOT merge. The orchestrator's merge train retries gh pr merge after you exit.
```

After successful rebase, orchestrator retries `gh pr merge --auto`.

### Merge train halts on CI failure

1. Read the failing check's logs via `gh run view <run-id>`.
2. Diagnose: is the failure caused by the PR being merged, or by an environment issue (flaky infrastructure, expired token)?
3. **If caused by the PR:** dispatch a fix subagent into the PR's existing worktree+branch with the failure as input. After fix push, retry merge.
4. **If environment:** fix the environment (rotate token, restart service) and re-run the check via `gh run rerun`. Then retry merge.
5. **Never bypass required checks.** That's the entire point of the merge train.

### Cohort-wide pattern duplication

If two reports show subagents both creating helpers/components that already exist (or that overlap with each other), demand a follow-up dedup pass **before letting the merge train land the PRs**:

1. Hold the second PR back from the merge train (just don't call `gh pr merge --auto` on it yet).
2. Dispatch a cleanup subagent into one of the worktrees: "Tasks 4.1 and 4.6 both added `formatDuration()` helpers. Consolidate into a single shared module under `<conventional-shared-path>` and update both call sites."
3. After cleanup PR merges, re-dispatch updates to both held PRs to use the shared helper. Then merge through the train normally.

### Mid-flight merge to integration branch

When `gh pr merge --auto` lands a PR while other cohort subagents are still working, their branches are now behind `main`. The merge train handles this via the rebase-only micro-subagent (above) when their PRs hit conflict; otherwise GitHub auto-rebases cleanly. No manual action.

## Stop Conditions

Stop dispatching new cohorts AND halt the merge train when any of these happen:

- The queue is empty (final sweep applies — see SKILL.md step 10).
- The user explicitly stops the run.
- A failure cascade: 3+ subagents report `failed` in a single cohort with overlapping root causes — pause and ask the user before continuing. Likely the plan or the local stack has a deeper issue.
- The merge train detects **broken main**: a PR merged successfully, but the next merge fails because main is now in a broken state. Investigate before any further dispatch or merge.
- Local infrastructure is broken (Docker daemon down, database unresponsive) and not recovering. Ask the user to repair before continuing — never broad-kill containers as a "fix."
- Required CI check is consistently failing on PRs that pass locally — likely an environment drift; surface to the user before allowing more PRs into the merge train.
