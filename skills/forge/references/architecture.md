# Forge — architecture & args reference

A walk-away autonomous web-app builder, expressed as a Workflow. One intake → it runs detached
through a **continuous closed verification loop** → hands back a deployed app with proof it works
first-shot. Canonical script: `skills/forge/forge.js` (the `forge` skill copies it into the project's
`.claude/workflows/` on first use). Full design rationale + the decisions behind every choice:
`docs/superpowers/specs/2026-05-29-forge-app-builder-design.md`.

## Phase flow

```
Detect      resume point from on-disk green state (skip when fresh)
Foundation  design tournament (DESIGN_N ∥ → judge) + architecture + scaffold
            + TRACER BULLET (north-star flow end-to-end, deployed, verified) → first milestone
Build       decompose → per file-disjoint cohort: builders ∥ (worktree-isolated, push branches) →
            adaptive branch on stall → SERIAL merge-train (lands branches in dependency order,
            one at a time — no races on main) → INCREMENTAL rolling oracle (impacted flows + smoke)
Harden      full 7-layer oracle, loop until CLEAN_STREAK_N consecutive greens (repairs reset
            the streak) → beauty loop governed by the convergence brake
Deploy      deploy (if creds) + RE-RUN the full oracle against the live URL (SSR/edge/env breakage)
Handoff     evidence dossier + maintainability kit + one-revision standby
```

`"main" is always green and always deployed` — the tracer bullet proves the spine early, green-lock
transcripts mean a new feature can't silently break an old one, and quality only ratchets up.

## The 7-layer oracle (a "clean streak" = all seven green N times)

1. **Static** — types · lint · format · dep audit · secret scan · dead-code
2. **Tests** — unit/integration/e2e from `acceptance.feature` (intent, not impl), mutation-checked on
   core modules, determinism harness + flake quarantine, requirement-coverage map
3. **Runtime** — boots clean (no console/network errors) · real browser drives every user story ·
   adversarial break-it QA
4. **Quality** — reference-anchored aesthetic panel · a11y (WCAG) · perf budget (Core Web Vitals)
5. **Security** — secret scan + dep audit + a red-team agent against the *running* app
6. **Desirability** — fresh-eyes acceptance (reads only SPEC + acceptance.feature, walks as 2–3
   personas vs the north-star)
7. **Prod** — the whole oracle re-run against the deployed URL

Every run emits a weighted **composite score** (function .35 · desirability .20 · beauty .20 ·
a11y .10 · perf .10 · security .05). The **brake** watches it for convergence; the handoff report
shows it.

## Integrity & resilience (built in)

- **Trustworthy green:** tests authored from the spec (not the code), mutation-checked, determinism
  harness — so "green" can't be faked or thrash on flakiness.
- **Scope sentinel:** YAGNI even with infinite time; flags scope creep AND scope loss at each boundary.
- **Incremental verification:** test-impact analysis re-runs only affected flows mid-build; full
  replay only at the hardening gate.
- **Resume:** journal + `resumeFromRunId`; cross-session the detect phase rebuilds from on-disk state.

Deferred to v2 (see spec §7): a cross-run experience base; live toggleable variations.

## Args

| arg | meaning |
|---|---|
| `runStamp` | timestamp string stamped at launch (scripts can't call `Date.now()`) |
| `specPath` / `acceptancePath` / `steeringPath` | the intake artifacts (default `.ai/forge/...`) |
| `creds` | `true` if deploy creds were provided at intake |
| `deploy` | `prod` (deploy + verify live) · `local` (bootable repo + screencast). Defaults to `prod` if `creds`. |
| `designN` | design-tournament candidates (default 6, budget-scaled) |
| `cleanStreakN` | consecutive clean full-oracle passes to certify (default 2) |
| `convergenceDelta` | beauty-loop brake threshold (default 0.01) |
| `startFrom` | force the entry phase (resume/debug) |
| `stopAfter` | bound the run to end after a phase (resume/debug — NOT a walk-away gate) |

## Testing

`skills/forge/test/` — a `vm`-based mock-agent harness runs the workflow body with stubbed
`agent`/`parallel`/`pipeline` and asserts the dispatch sequence; pure helpers (cohort packing,
convergence, test-impact) are unit-tested. Run: `node --test --test-timeout=20000 skills/forge/test/forge.test.mjs`.
The real acceptance test is a live smoke run on a throwaway idea.
