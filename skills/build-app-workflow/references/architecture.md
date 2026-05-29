# `build-app` workflow — the deterministic autonomous-appbuilder

A drop-in alternative to the `00-build-app` → `07-smoke-test-app` skill chain, expressed as a
**Workflow**. The canonical script ships in this plugin at `skills/build-app-workflow/build-app.js`;
the `build-app-workflow` skill copies it into the project's `.claude/workflows/build-app.js` on first
use so `Workflow({name:'build-app'})` resolves. It does the *same seven phases* but moves the
orchestration from a fallible main-loop agent into deterministic JavaScript.

## Why a workflow beats the skill chain

| Concern | Skill chain (`00-build-app`) | This workflow |
|---|---|---|
| **"Agent writes artifacts inline"** | Defended with a ~200-line Compliance Contract + Red-flags table + Step-6 self-audit | **Impossible.** A JS script has no hands — it can only call `agent()`. The whole class of bug is deleted. |
| **Context bloat over 7 phases** | "Lean main agent" discipline, manual `Read master-plan` instead of transcript | Automatic — the orchestrator is code and holds zero LLM context; every `agent()` is fresh. |
| **Subagent report parsing** | Parse `=== SUBAGENT REPORT ===` text; re-dispatch on malformed | **Schema-validated** returns; runtime retries until the shape is right. No parsing. |
| **Trusting self-report** (`simplify_ran: yes`) | Believed unless the orchestrator happens to notice | **Adversarial verifier agent** reads the PR diff + card *before merge* and re-dispatches on lies. |
| **Resume** | Re-derive entry phase from checkboxes | Same detection agent **plus** the workflow journal + `resumeFromRunId` (near-free re-runs). |
| **Parallel file races** | Manual `git worktree add` in every subagent prompt | Native `isolation: 'worktree'` on parallel builders. |
| **Merge ordering** | Orchestrator-owned merge train (prose contract) | One deterministic merge-train agent per wave, fed a code-computed dependency order. |

The leaf phase logic is **unchanged** — Phases 1/2/3/4/7 agents *invoke the existing
`autonomous-appbuilder:0X-*` skills*; Phase 5 builders follow `05-plan-executor`'s
`subagent-prompt.md`; Phase 6 reviewers follow `06-plan-reviewer`'s `review-subagent-prompt.md`.
We only replaced the two **orchestrators** — the exact parts that were fragile because they ran in a
main loop.

## The execution shape

```
detect entry phase (read master-plan checkboxes)
  └ P1 Discover  → 1 agent  (01-discover-idea)            → .ai/PRD.md + Phase-0 stub
  └ P2 Design    → N agents ∥ (02 / frontend-design)      → docs/design-ideas/.../design-NN.html
  └ P3 Scaffold  → 1 agent  (03-scaffold-ai-canon)        → expanded master-plan + Waves + cards
  └ P4 Bootstrap → 1 agent  (04-bootstrap-env) [+1 repair] → dev boots green, env, runbook
  └ P5 Execute   → per wave (BARRIER — W2 imports W1):
                     pack ∥ tasks into file-disjoint cohorts
                       → builders ∥ (worktree-isolated, subagent-prompt contract)
                       → adversarial verifier ∥ (before merge)
                       → re-dispatch failures once
                       → 1 merge-train agent (dependency-ordered gh pr merge --auto)
  └ P6 Review    → 1 agent per shipped task ∥ (optional; issues_found → fix side-plan)
  └ P7 Smoke     → 1 agent (07-smoke-test-app) → 4 runtime gates
```

`parallel()` per wave is the **legitimate barrier case**: W2's tasks `import` from W1's foundation
files, so the whole wave must land before the next starts. Within a wave, the `packCohorts()`
disjoint-set check on `files_predicted` is `05-plan-executor`'s "no hard cap, conflict-check on
Files (predicted)" rule — in code.

## The interview lives in the main-loop wrapper (NOT in the workflow)

A workflow runs detached and **cannot prompt the user**. So the interview happens *before* launch,
in the main session, and its answers are passed in via `args.interview`. This is the
"scout inline, then hand the work-list to the workflow" pattern.

### Supervised (default) — run this wrapper in the main loop:

1. **Tool preflight** (Bash): `node>=20`, `pnpm>=10`, `git`, `gh auth status`, a browser-driving MCP.
   Hard-block on any missing critical tool.
2. **Interview** via `AskUserQuestion` (≤4 questions per call — maps the 6 canonical intake fields):
   - **Q1 — Product type:** SaaS web app · static/docs · internal tool · CLI/library *(multiSelect)*
   - **Q2 — Audience:** who is the primary user? *(free text via "Other" expected)*
   - **Q3 — MVP must-dos:** the top 1–3 things it must do *(free text)*
   - **Q4 — Aesthetic + stack:** calm · playful · bold · institutional · agent's choice; +stack pref
   Anything skipped → the workflow applies `01-discover-idea`'s tier defaults and logs the pick.
3. **Launch phase-by-phase with checkpoints.** Run the workflow with `args.stopAfterPhase = 1`,
   show the PRD via `AskUserQuestion` (ok / redo:<fb> / abort), then resume with
   `resumeFromRunId` + `stopAfterPhase = 2`, and so on for the 3 gated phases (1, 2, 3 — and 4 if
   `gates=all`). Resume cache makes already-run phases instant. Phases 5–7 run unattended.

### Autonomous (`gates: 'none'`) — one shot:

Skip the interview (or send one 5-minute soft-timeout context message), then launch with
`stopAfterPhase = 8` so it runs all seven phases end-to-end. Every load-bearing decision is appended
to `.ai/agent-logs/autonomous-decisions-<stamp>.md`.

## How to invoke

```js
// AUTONOMOUS — full run, no stops:
Workflow({ name: 'build-app', args: {
  idea: 'a spaced-repetition flashcard app for med students',
  gates: 'none', review: 'on', designN: 10,
  runStamp: '2026-05-29-1530',           // pass a stamp — Date.now() is unavailable in scripts
  interview: { productType: 'SaaS web app', audience: 'medical students',
               mvp: ['create decks','study session','progress'], aesthetic: 'calm', language: 'English' }
}})

// SUPERVISED — checkpoint after Phase 1, then resume:
Workflow({ name: 'build-app', args: { idea: '...', gates: 'default', stopAfterPhase: 1,
                                      runStamp: '2026-05-29-1530', interview: {...} } })
// → returns { kind:'checkpoint', after_phase:1, prd:{...} }; show it, get approval, then:
Workflow({ name: 'build-app', resumeFromRunId: '<runId>', args: { ...same..., stopAfterPhase: 2 } })
```

## Key `args`

| arg | meaning |
|---|---|
| `idea` | the one-line idea (or empty → infer from repo) |
| `gates` | `default` (3 checkpoints, via wrapper) · `none` (autonomous) · `all` (+Phase-4 gate) |
| `interview` | `{ productType, audience, mvp, aesthetic, stack, constraints, language, pageType, designPick }` |
| `review` | `off` (default) · `on` · `full` (adds security review) |
| `reviewIter` | review passes (default 1) |
| `designN` | design explorations (default budget-scaled ~10) |
| `deploy` | `local` (default) · `prod` |
| `runStamp` | timestamp string you stamp at launch (scripts can't call `Date.now()`) |
| `stopAfterPhase` | run phases ≤ N then return a checkpoint (supervised); `8` = run all |
| `startFromPhase` | force entry phase (else auto-detected from master-plan checkboxes) |

## Resume / kill safety

Killed mid-run? Re-launch with `resumeFromRunId` (same session) — unchanged `agent()` calls return
cached, only new/edited ones re-run. Cross-session, the detection agent re-derives the entry phase
from `.ai/master-plan.md` checkboxes, exactly like `00-build-app`.
