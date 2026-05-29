# Build-app skills — index

The seven skills in this directory compose into the `/00-build-app` orchestrator. Each is also independently invocable by name for targeted use without the full pipeline.

> **TL;DR for the impatient:** start with `00-build-app` and let it route. Sub-skills are invoked from there. Don't read all the SKILL.md files end-to-end — let the orchestrator load them as it needs.

## The seven skills

| # | Skill | What it owns | Invoked from |
|---|-------|--------------|--------------|
| 0 | [`00-build-app`](./00-build-app/SKILL.md) | Orchestrator. 7 phases, 2 modes, decision-log audit, 3 strategic checkpoints. | User (slash command or natural language) |
| 1 | [`01-discover-idea`](./01-discover-idea/SKILL.md) | `.ai/PRD.md` + master-plan stub (Phase 0) + CLAUDE.md skeleton | `00-build-app` Phase 1 |
| 2 | [`02-design-create-n-htmls`](./02-design-create-n-htmls/SKILL.md) | N parallel HTML design explorations under `docs/design-ideas/` | `00-build-app` Phase 2 |
| 3 | [`03-scaffold-ai-canon`](./03-scaffold-ai-canon/SKILL.md) | Light `.ai/` docs + EXPANDED master-plan with Waves table + per-task cards (auto-chained dispatch) | `00-build-app` Phase 3 |
| 4 | [`04-bootstrap-env`](./04-bootstrap-env/SKILL.md) | Local dev stack boots green; `.env.local` populated; runbook seeded | `00-build-app` Phase 4 |
| 5 | [`05-plan-executor`](./05-plan-executor/SKILL.md) | Per-task subagent dispatch, worktrees, 3-tier tests, simplify pass, PR-merge-to-main | `00-build-app` Phase 5 |
| 6 | [`06-plan-reviewer`](./06-plan-reviewer/SKILL.md) | Per-`[x]`-task audit subagents, coverage check, surgical fixes | `00-build-app` Phase 6 (opt-in) |
| 7 | [`07-smoke-test-app`](./07-smoke-test-app/SKILL.md) | 4 narrow gates: dev boots, hydrates, auth round-trips, golden CRUD round-trips | `00-build-app` Phase 7 |

## Deterministic Workflow variants (Claude Code only)

| Skill | What it owns | Relationship |
|-------|--------------|--------------|
| [`build-app-workflow`](./build-app-workflow/SKILL.md) | Bundles a [Workflow](./build-app-workflow/build-app.js) that runs all seven phases as deterministic code (schema-validated reports, worktree-isolated builders, adversarial verify-before-merge, code-owned merge train, journal resume). Bootstraps the script into the project's `.claude/workflows/`, runs tool-preflight + the interview, then launches it. | **Alternative orchestrator** to `00-build-app`. Reuses the seven leaf skills as agent payloads; replaces only the main-loop orchestration. Architecture + rationale: [`references/architecture.md`](./build-app-workflow/references/architecture.md). |
| [`forge`](./forge/SKILL.md) | Bundles a [Workflow](./forge/forge.js) for a **walk-away** build: one pre-launch intake, then a detached **continuous closed verification loop** (7-layer oracle drives every flow until a clean streak) → deployed, first-shot-verified app + evidence dossier. Tracer-bullet milestone, trustworthy-green tests, beauty loop with a convergence brake, `vm`-based mock-agent test harness. | **Clean-slate second workflow** — different *contract* (walk-away + first-shot guarantee), not a reimplementation of the skill chain. Architecture: [`references/architecture.md`](./forge/references/architecture.md); design spec in `docs/superpowers/specs/`. |

## Universal contracts (shared across all skills)

These rules apply to every skill in the pipeline. Each skill restates the parts relevant to it; the canonical statement is here.

### 1. Invocation contract

**Every skill is invoked through your environment's skill-invocation primitive. The caller never reproduces the skill's work inline.** Each skill's `> Invocation contract:` block at the top of its `SKILL.md` documents what the caller MUST NOT do. The orchestrator's compliance audit (Step 6 of `00-build-app`) verifies every phase by its artifacts on disk + master-plan checkbox state + decision-log entry — three independent signals that are identical across environments.

### 2. Test-coverage contract (Phase 5 + 6)

**Every code-shipping task delivers three test tiers:** unit + integration + e2e. Skip only via whitelisted reason (`pure-config-no-logic`, `pure-presentation-no-boundaries`, `no-user-visible-surface`, `docs-only-task`). Defined in `05-plan-executor/SKILL.md § Test-coverage contract`; enforced by `06-plan-reviewer` Step 5a.

### 3. Isolation + PR contract (Phase 5 + 6)

**Every parallel agent OR every code-touching task in master-plan phases 1+ runs in its own isolated working copy and merges its own PR to `main`.** Cleanup / recovery / wave-fix / log / doc-sync subagents may share the main tree (sequential, single-purpose). Defined in `05-plan-executor/SKILL.md § Isolation contract` and `§ Integration contract`.

### 4. Granularity contract (Phase 5)

**One master-plan task = one agent dispatch.** Bundling tasks is forbidden. The dispatching agent keeps the granularity of the plan.

### 5. Required skill invocations inside subagents

Every implementing or reviewing subagent MUST invoke:

- `simplify` on its diff, before commit. Non-negotiable.
- `frontend-design` if its diff touches `.tsx`/`.jsx`/`.css`/`.scss`/`.html` files.

These are the only two skill invocations expected from subagents; the orchestrator handles all phase-level skill routing.

## Reading order if you ARE going to dive in

For someone new to this skill set who wants to understand it, not just run it:

1. `00-build-app/SKILL.md` — the spine. Compliance contract + Red Flags table at the top tells you what NOT to do; the phase loop tells you what each sub-skill produces.
2. `05-plan-executor/SKILL.md` — the longest phase, the most contracts. Granularity / Isolation / Integration / Card-lifecycle / Test-coverage / Wave contracts all live here.
3. `05-plan-executor/references/subagent-prompt.md` — the 13-step lifecycle every code-shipping subagent follows. This is the contract that makes a task `[x]`.
4. `03-scaffold-ai-canon/SKILL.md § REQUIRED — Waves table` — the format the executor consumes.

The other four skills (01, 02, 04, 07) are short and single-purpose; read their `SKILL.md` only when the orchestrator routes through them.

## Key conventions

- **Project language for `.ai/` docs follows `CLAUDE.md`.** Code, identifiers, commit messages stay English.
- **Master-plan checkboxes are the resume state.** Killing the orchestrator mid-run, switching contexts, or re-invoking days later all resume cleanly because artifacts ARE state.
- **`.ai/agent-logs/`** holds (in increasing time-resolution):
  - `run-summary-<YYYY-MM-DD-HHMM>.md` — **chronological orchestration timeline** for one `/00-build-app` run. ASCII tree, one line per dispatch/return, scannable top-to-bottom. The "what happened, in what order" view (format spec in `00-build-app/SKILL.md` § Step 2.6).
  - `autonomous-decisions-<date>.md` — load-bearing decisions with WHY (autonomous mode only).
  - `findings-<date>-<plan-slug>.md` — cohort engineering findings from `05-plan-executor`.
  - `review-findings-<date>.md` — `06-plan-reviewer` audit results.
  - `smoke-<date>.md` — `07-smoke-test-app` evidence.

  All five markdown logs are committed as project history.

## Standalone use

Each skill works without the orchestrator:

- `01-discover-idea` — write a PRD for a fresh project
- `02-design-create-n-htmls` — N HTML design explorations for any page
- `05-plan-executor` Mode B — execute one task from any markdown plan
- `06-plan-reviewer` Mode B — review one shipped task
- `07-smoke-test-app` — narrow runtime sanity check

`03-scaffold-ai-canon` and `04-bootstrap-env` are technically standalone-invocable too, but they assume locked PRD / techstack inputs respectively.

## What this directory does NOT contain

- Stack-specific code generation guidance — that lives in plugin skills (`vercel:nextjs`, `vercel:shadcn`, `supabase:supabase`, etc.) which subagents invoke when their task touches the relevant stack.
- Tool wrappers — browser MCP servers, file editors, shell primitives. Subagents pick whichever ones their environment provides per the project's `CLAUDE.md § Browser tooling` table.
- Project-specific config — that lives in this project's `CLAUDE.md` and `.ai/*.md` docs, not here.
