# Task Card Template — `master-plan-points/<id>.md`

One file per task in the master plan. The scaffold skill generates these alongside the master plan with **Acceptance criteria (abstract) + Files (predicted) + Dependencies** only. The executor subagent **refines Acceptance criteria into concrete observable form** as its first action (before any code), then fills **Implementation log + Files (actual)** as it works. The reviewer subagent appends to **Review log** in Phase 6.

## Why two layers inside Acceptance criteria

Acceptance criteria pre-written in detail at scaffold time fabricate specifics (paths, function names, test files) that don't match what the code actually wants. The scaffolder has shallow per-task context — it just batched 30 cards. The executing subagent has fresh context and full bandwidth for *this one task*; it writes the testable, path-specific criteria when it can actually verify them.

So Acceptance criteria has TWO layers, written at different times by different agents, in the SAME section:

| Layer inside Acceptance criteria | Who writes | When | Shape |
|---|---|---|---|
| **Scaffolder intent** | scaffolder | at canon-scaffold | 1–2 abstract bullets. Verbs and outcomes. No paths. |
| **Definition of Done** | executor subagent | first action, before any code | Observable, testable bullets with file paths, test specs, HTTP shapes. Must satisfy the Scaffolder intent above. |

Other fields:

| Field | Who writes | When |
|---|---|---|
| Files (predicted) | scaffolder | at canon-scaffold |
| Dependencies | scaffolder | at canon-scaffold |
| Files (actual) | executor subagent | end of task |
| Implementation log | executor subagent | during work, append-only |
| Review log | reviewer subagent | Phase 6, append-only |

## Template

```markdown
# Task <id> — <one-line title from master plan>

**Phase:** <phase number + name>
**Estimate:** <q | s | wall-clock>
**Tags:** <db / e2e / breaking / etc.>
**Status:** `[ ]` (current — sync with master-plan.md row)

## Acceptance criteria

> **Scaffolder intent (abstract — verbs and outcomes only):**
>
> - <1–2 bullets. What success MEANS. No file paths, function names, routes, library names, or test specs. Drawn directly from the PRD/functional-spec line this task serves.>

> **Definition of Done (executor — written BEFORE any code; satisfies the intent above):**
>
> - [ ] <observable criterion 1 — e.g. "POST /api/users with valid body returns 201 + row in users table">
> - [ ] <observable criterion 2 — e.g. "Invalid email or weak password returns 400 with field-level errors">
> - [ ] <observable criterion 3 — e.g. "Duplicate email returns 409">
> - [ ] Test coverage: unit @<path>, integration @<path>, e2e @<path> (or skip reason from whitelist)
> - [ ] Verification gates pass: typecheck, lint, build, test, e2e
> - [ ] Code-review skill ran on diff; frontend-design skill ran (if UI was touched)

## Files (predicted)

<scaffolder writes — best-guess paths the executor will touch, one per line.
 Used by the orchestrator for the disjoint-set conflict check at dispatch.
 May be EMPTY for ambiguous tasks — the orchestrator over-serializes those,
 no correctness risk. The executor records actuals in "Files (actual)" later.>

## Dependencies

- **Depends on:** <other task IDs that must be `[x]` first; "none" if standalone>
- **Blocks:** <task IDs that depend on this one; for awareness, not enforced>

## Files (actual)

<executor fills at end of task — actual paths touched, verifies the prediction.>

## Implementation log

(Filled in by executor subagent during work — append, don't overwrite)

```
### YYYY-MM-DD HH:MM — agent <id>

- Branch: feature/<id>-<slug>
- PR: <url>
- Files touched: <list>
- Decisions: <what + why for non-obvious calls>
- Test results: typecheck=p lint=p build=p test=p e2e=p
- Status flipped: [ ] → [~] → [c] → [t] → [x]
```

## Review log

(Filled in by reviewer subagent during Phase 6 — append-only)

```
### Review — YYYY-MM-DD HH:MM — agent <id>

- Baseline verdict: <green / failures>
- Changes: <surgical fix or "none — audit clean">
- Review addition: <only if verdict=extended; what + why + files>
- Gaps closed: <integration glue added; "none">
- Post-review verdict: clean | improved | extended | issues_found | blocked | failed
```
```

## How to fill at scaffold time

When generating cards from the master plan, the scaffolder writes ONLY the **Scaffolder intent** block inside Acceptance criteria, plus Files (predicted) + Dependencies. Everything else is the executor's responsibility.

1. **Title + ID** — copy from the master-plan row.
2. **Acceptance criteria → Scaffolder intent** — 1–2 sentences. Verbs and outcomes only. Pull from the PRD/functional-spec line this task serves. Leave the **Definition of Done** block as the empty `> **Definition of Done...**` template; the executor fills its bullets. See "Intent is abstract — scaffolder discipline" in `03-scaffold-ai-canon/SKILL.md` for the rule and the two-engineers test.
3. **Files (predicted)** — best-guess paths from `site-map.md` + `database-architecture.md`. If you genuinely don't know what the task will touch, **leave the section empty** rather than guessing. The orchestrator's conflict check treats an empty Files list as "could touch anything" and serializes that task. Conservative, but safe.
4. **Dependencies** — derive from the Waves table (`→` arrows) and obvious file overlaps.
5. **Files (actual), Implementation log, Review log** — leave the headers empty (the latter two with their inner code-fence template). Subagents fill them at their respective phases.

## How the executor fills at execution time

The subagent's **first action** (before any code, after reading context) is to write the **Definition of Done** bullets inside the Acceptance criteria section. The orchestrator's done-check rejects any task whose Definition of Done bullets are still placeholders.

The Definition of Done bullets must:
- Be observable (someone other than the agent can verify by running the system)
- Reference concrete file paths and test specs (this is what fresh context lets the agent do that the scaffolder couldn't)
- Satisfy the Scaffolder intent above — if the DoD describes work the intent didn't ask for, the agent has re-scoped the task and must flag it instead of proceeding

If the DoD diverges from the Scaffolder intent (agent thinks the intent is wrong, or sees a different valid interpretation), the agent reports `pr_state: needs_human_review` with the divergence noted in the Implementation log instead of shipping silently.

## Migration — existing cards

Cards already filled under the older flat schema (just `## Acceptance criteria` with no Intent/DoD split) keep their existing content. Don't rewrite them. The executor handles both shapes — it checks for a `Definition of Done` marker inside the Acceptance criteria section; if absent, it treats the flat bullets as the contract and proceeds. New schema applies to newly-scaffolded plans.

## Anti-patterns

- ❌ Scaffolder writes the Definition of Done bullets. That's the executor's job — pre-baking them fabricates specifics that don't match the code.
- ❌ Scaffolder intent that leaks implementation: "Add `createUser()` in `lib/users.ts` returning `{id, email}`". Should be: "A new user can create an account by providing email + password, and the system persists them for future login."
- ❌ Files (predicted) padded with everything that *might* be touched. Be selective; an over-padded list serializes too many cohorts.
- ❌ Executor proceeds to code without filling Definition of Done first.
- ❌ Definition of Done that just restates Scaffolder intent in different words. Add real, testable detail.
- ❌ Filling Implementation log at scaffold time. That's the executor's job.

## Example — short version

Quick (`q`) tasks still use the same schema, just sparser:

```markdown
# Task 9.6 — Update CLAUDE.md with deploy notes

**Phase:** 9 — Deploy + handoff
**Estimate:** q
**Status:** `[-]`

## Acceptance criteria

> **Scaffolder intent:**
> - Future agents touching deployment can find the current procedure and recent gotchas from one starting point.

> **Definition of Done (executor — fills before work):**
> - (Executor fills before any work. For doc-only `[-]` tasks the DoD is small but still required:
>    e.g., "CLAUDE.md has a `## Deployment` section linking to docs/runbook.md and noting the
>    post-9.3/9.4 surprises observed in the agent log".)

## Files (predicted)

- CLAUDE.md

## Dependencies

- **Depends on:** 9.3, 9.4
```
