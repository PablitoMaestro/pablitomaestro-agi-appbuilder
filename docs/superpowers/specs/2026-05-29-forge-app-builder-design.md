# Forge — autonomous app builder workflow (design spec)

**Date:** 2026-05-29 · **Status:** approved (design) · **Working name:** Forge
**Author:** brainstormed with PablitoMaestro

## Summary

A second build workflow for the `autonomous-appbuilder` plugin, designed clean-slate (not bound by
the existing skill chain). Its single promise: **you describe an app, walk away, and come back to a
fully-functioning, beautiful web app at a live URL — with courtroom-grade proof it works on first
shot.** It may run for hours or days; time is not a constraint, *results are*.

It is distinct from `build-app`: that workflow ports the existing 7-phase skill chain into
deterministic code. Forge is a from-scratch design optimized for one thing — **first-shot-correct,
beautiful results with a walk-away UX** — via a continuous closed verification loop.

**North-star feel:** a few sharp questions → one confident sign-off → walk away while an
always-green, always-deployed app builds and proves itself → a notification with a live link and
courtroom-grade evidence → one optional revision.

## Locked decisions

| Decision | Choice | Consequence |
|---|---|---|
| Interaction model | **Walk-away** | One excellent intake; zero required interruptions; notify + live URL + report at the end. |
| Verification bar | **Maximal oracle** | Build + types + lint + full test pyramid + real-browser drive of every story + visual + a11y + perf + zero console/network errors. |
| Search strategy | **Layered + adaptive** | Breadth (parallel candidates + judge panels) at taste/risk decisions; depth in execution; branch to alternatives when a loop stalls. |
| App scope (v1) | **Web apps, done excellently** | Full browser oracle is achievable → the first-shot guarantee is credible. |
| Delivery | **Live URL if creds, else local + walkthrough video** | Deploy when creds gathered at intake; otherwise a bootable repo + screencast. |
| Verify topology | **Continuous closed-loop** | Verify-as-you-go; "main" is always green and always deployed; whole-app re-verifies after every change. |

## 1. The walk-away experience (UX)

Three sharp moments, not a continuous presence.

### ① Intake — the only human touchpoint (main session, pre-launch)

Walk-away's one failure mode is building the wrong thing for days. The intake eliminates it.

- **React, don't author.** From minimal input the agent proposes a *complete, opinionated* spec
  (using research + best-practice patterns for the app category); the user redlines rather than
  authors. Far lower burden than a 15-question form.
- **Adaptive interview.** Branching `AskUserQuestion`s calibrated to the idea: purpose, primary
  users, the 2–5 must-have flows, data shape, integrations, aesthetic/brand, anything off-limits,
  deploy creds (optional), notify channel, the north-star sentence.
- **Live research.** If the user names a reference site or drops a URL, the agent studies it and
  pulls brand/aesthetic cues.
- **Three sign-off artifacts** produced before launch:
  - `SPEC.md` — a crisp "here is exactly what I will build" (the contract every later check traces to).
  - `acceptance.feature` — the spec's requirements expressed as **executable Gherkin-style acceptance
    scenarios** (see §3, *Living spec*). This is authored at intake, with the user, so intent is
    captured as runnable criteria from the very start.
  - a **clickable static prototype** — the 3–4 key screens as throwaway HTML, generated in minutes,
    so the user validates *flow and look* before the long run begins.
- **Upfront effort/cost estimate.** Before launch the agent estimates "~X hours / ~$Y to reach a
  clean streak" and the user sets a **ceiling** — walk-away with a known envelope, not a blank cheque.
- The sign-off **is the launch button.** Not a mid-run gate (none exist) — it is "measure twice,
  then leave."

### ② During the run — silent by default, watchable by choice

- Zero required interaction.
- Continuous append-only **build journal** (live progress tree + decision log).
- A **rolling preview URL** goes live the moment the first build is runnable, and updates as the app
  grows. Peekable via `/workflows` or a generated status page.
- Optional, **non-blocking milestone pings** (tracer-bullet live, MVP live, entering polish, done).
- **Non-blocking steering inbox:** the Forge reads `STEERING.md` at each milestone boundary; if the
  user dropped notes ("make it darker", "drop the calendar") it folds them in; if untouched, nothing
  changes. Async course-correction that never breaks walk-away.
- Kill/resume is always safe (journal-based resume).

### ③ Handoff — a delivery package, not a message

- **Live URL** (or local + screencast if no creds).
- **Delivery report:** per-requirement evidence (a clip/screenshot of the agent *driving* each flow),
  the composite scorecard, decisions + why, known limitations, honest effort/cost, lessons learned.
- **Confidence dossier:** calibrated, per-flow uncertainty rather than a flat "all green" — e.g.
  "95% confident on checkout; 70% on the bulk-import edge case — here's why, and what I'd test next."
  Honest calibration beats false certainty on a walk-away deliverable.
- **Two-way doors:** the 1–2 most contentious decisions ship as **live toggleable variations** inside
  the delivered app (e.g. two onboarding flows, two nav patterns), so the revision round is "pick A/B
  live," not "describe what you meant."
- **~60-second walkthrough screencast.**
- **Maintainability kit:** architecture map + "where to edit what" + `SPEC.md` + plan, so the app is
  extensible, not a black box.
- **Observability baked into the delivered app:** error tracking + structured logging + a health
  endpoint, so the app is debuggable once it's live in the real world ("production-ready" includes
  "diagnosable in production").
- Stands by for **one free revision round** — either a free-form tweak ("bigger hero, add X" →
  re-runs just that slice through the oracle) or simply flipping a two-way-door variation.

## 2. The engine — five phases over a continuous closed loop

Verification is not a phase; it is a loop that wraps every unit of work. Nothing integrates until
it is green, and the whole app re-proves itself after every change.

### Phase 0 — Intake (main session, pre-launch)
React-don't-author interview → `SPEC.md` + `acceptance.feature` + clickable prototype + effort/cost
ceiling → one sign-off launches the workflow. Seeds `STEERING.md` (empty), creds, north-star, notify
channel.

### Phase 1 — Foundation + tracer bullet
- **Design tournament** (breadth): N design directions generated in parallel → diverse judge panel
  picks (anchored to brief + references) → design tokens locked.
- **Architecture decision** (breadth only where risky/novel): 2–3 approaches → judge → pick.
- Scaffold; get dev green; deploy a hello-world → **rolling preview URL goes live**.
- Build the **tracer bullet**: the single north-star flow end-to-end (auth + data + UI + deploy),
  pushed through the full oracle → **milestone ping #1 with the live link**. Proves the spine before
  any fan-out — a wrong foundation is caught in ~an hour, not two days.

### Phase 2 — Continuous build (depth + adaptive)
- Decompose remaining work into units (features/screens).
- Each unit: **build → verify-its-slice → repair** loop in an isolated worktree; integrates **only
  when green**.
- After every integration, a **rolling whole-app oracle** replays all previously-green flows from
  their **green-lock transcripts** — a new feature cannot silently break an old one.
- **Adaptive branch:** if a unit's repair loop stalls after K attempts, spawn alternative approaches
  in parallel → judge → take the winner.
- `STEERING.md` read at each unit boundary.

### Phase 3 — Whole-app hardening (loop tightens to a gate)
- The full seven-layer oracle runs against the entire app; repairs everything; **loops until clean N
  consecutive times** — that streak is the first-shot certification.
- **Beauty loop** runs here (§4).
- The **brake** governs: stop when convergence detection says the composite score has stopped
  improving meaningfully.

### Phase 4 — Deploy + re-verify in prod
- Deploy to the real URL (if creds); **re-run the full oracle against the deployed app** — catches
  SSR/edge/env-only breakage local never shows. Local-only path records the walkthrough video.

### Phase 5 — Handoff
- Assemble the delivery package (§1③); notify; stand by for one revision round.

### Cross-cutting (all phases)
- **Journal-based resume:** kill anytime, re-launch, pick up from the last green state.
- **Lessons-learned memory:** appended when a bug class recurs, so mistakes aren't repeated.
- **Honest effort/cost reporting** against the ceiling set at intake.
- **Scope sentinel:** enforces YAGNI even with infinite time — keeps work tied to `SPEC.md` +
  north-star; flags/avoids unrequested scope (the failure mode of "time is no issue" is gold-plating).

### Cross-run experience base (compounding effectiveness)
The biggest long-term lever: a **persistent, versioned library that compounds across every build**,
not just within one run. It accumulates:
- **oracle-passed components** (harvested from prior builds — already tested, already beautiful),
- **solved bug-classes** + their fixes (so a known failure mode is never re-debugged from scratch),
- **winning design directions** per app-category, and **stack recipes** that reached a clean streak.

A new run **retrieves and composes** proven blocks for anything that matches, and only builds
net-new — so Forge gets faster *and* better every time it runs. Governance (must be designed, not
hand-waved):
- **Provenance + trust:** only artifacts that passed the full oracle (and ideally shipped) are
  admitted; each entry records the run, the oracle scorecard, and a content hash.
- **Staleness:** entries are version-pinned to their dependency set; a retrieved block is re-verified
  in the new context before reuse (trust-but-verify — never assume a harvested block still passes).
- **Storage:** a dedicated location (see §6) outside any single project, namespaced so private app
  code never leaks between unrelated builds.
- **Opt-out:** a run can be told to ignore the experience base (clean-room build).

Key invariant: **"main" is always green and always deployed.** Every milestone links a working app;
green-lock means quality only ratchets up.

## 3. The verification oracle

A "clean streak" = all seven layers green N consecutive times.

| Layer | What runs |
|---|---|
| **Static** | typecheck · lint · format · dependency audit · secret scan · dead-code |
| **Tests** | unit + integration + e2e — driven by the **executable acceptance scenarios** (`acceptance.feature`, intent not implementation), validated by mutation testing, run under the determinism harness with flake quarantine; emits a **requirement-coverage map** |
| **Runtime** | boots with zero console/network errors · real browser **drives every user story** (click/type/assert) · **persona drivers** (2–3 user types) · **adversarial break-it QA** (fuzz/abuse) |
| **Quality** | aesthetic judge panel (**reference-anchored**) · accessibility (WCAG) · performance budget (Core Web Vitals) |
| **Security** | static (secret scan, dep audit) **plus a red-team agent** that actively attempts auth bypass, injection, IDOR, and secret exfil against the *running* app |
| **Desirability** | **product-sense judge** vs north-star · **fresh-eyes acceptance agent** (reads only `SPEC.md` + `acceptance.feature`, accepts as the end user) |
| **Prod** | the entire oracle **re-run against the deployed URL** |

### Trustworthy green (the core integrity mechanism)
The same intelligence writing code, tests, and pass/fail judgments is a circularity. Broken by:
1. **Independent adversarial test author** — writes tests from `SPEC.md`, never from the
   implementation, so tests encode intent.
2. **Mutation testing** — inject faults; confirm tests fail. Tests that don't catch injected bugs are
   theater and are rejected.
3. **Determinism harness** — seeded RNG, frozen clock, mocked network boundaries — + **flake
   quarantine** so the loop never "repairs" something that was never broken.

### Living spec (single source of truth for intent)
The requirements in `SPEC.md` are expressed at intake as **executable Gherkin-style acceptance
scenarios** (`acceptance.feature`). That one artifact then *is* the e2e suite, *is* the
requirement-coverage map, *is* the fresh-eyes acceptance script — eliminating spec/test drift
because intent and verification share a source. An **intent-drift detector** periodically re-derives
"what does this app actually do?" purely from the current code and diffs it against the living spec;
divergence (scope creep or scope loss) is flagged and corrected — catching silent drift over a long
run.

### Right-and-whole verification
- **Requirement coverage:** every scenario in `acceptance.feature` maps to ≥1 passing flow; an
  uncovered requirement is a flagged gap, not a silent omission.
- **Fresh-eyes acceptance agent:** a final agent that never saw the build reads only `SPEC.md` +
  `acceptance.feature` and tries to accept the app as the end user — the ultimate walk-away backstop.

### Composite scorecard
Every oracle run emits a weighted composite score (function · desirability · beauty · a11y · perf ·
security). This single number is what the **brake** watches for convergence and what the delivery
report shows.

### Diverse judges
All judge panels use distinct lenses (correctness, product, a11y, perf, security, aesthetics) — never
N identical judges, which collapse to one opinion.

## 4. Beauty loop & design tournament

- **Tournament:** N directions (frontend-design principles) → diverse aesthetic panel scores vs brief
  + references → winner → tokens locked.
- **Refine loop:** screenshot *every* screen (real browser) → panel scores against the approved
  prototype + references + named heuristics → targeted refinements → **re-run visual AND functional
  oracle** (polish can never break behavior) → iterate until score threshold AND convergence brake.
- **Explicit detail checklist** (what separates "looks AI-generated" from "designed"):
  micro-interactions, empty/loading/error states, responsive breakpoints, dark mode, motion.

## 5. Effectiveness & multi-day resilience

### Effective scheduling
- **Critical-path-first:** north-star flow before nice-to-haves.
- **Incremental verification:** test-impact analysis re-runs only the oracle slices a change touches
  (running the full suite every loop is fatal over days).
- **Content-hash caching:** unchanged-and-already-green units aren't re-verified.

### Survive running for days
- **"Blocked-waiting-on-external" state:** provider/registry/rate-limit hiccups pause *one branch*
  with backoff and resume when the dependency recovers — never fail the whole run.
- **Environment janitor:** detects/rebuilds corrupted worktrees, prunes orphan branches, reclaims
  disk.
- **Dependency pinning + audit gate:** a long run can't drift into a broken or unsafe dep tree.

## 6. Implementation notes (mapping to the Workflow tool)

- **Packaging:** ship exactly like `build-app-workflow` — a plugin skill (`skills/forge/`) bundling
  `forge.js`, that bootstraps the script into the project's `.claude/workflows/`, then runs the
  intake (a workflow cannot prompt mid-run) and launches it. Claude Code only (needs the `Workflow`
  tool); Codex falls back to the skill chain.
- **Intake = main-loop wrapper** (preflight + `AskUserQuestion` interview + prototype + sign-off),
  passing everything into the workflow via `args`.
- **Loops:** the continuous closed loop is `pipeline()` over units (build → verify → repair stages),
  with `parallel()` barriers only where genuinely needed (tournament judging, whole-app oracle gate).
  Adaptive branching = spawn alternative-approach agents on stall, judge, keep winner.
- **Schemas:** every agent returns a schema-validated object (oracle scorecard, repair report,
  judge verdict, requirement-coverage map) — no text parsing.
- **Resume:** `resumeFromRunId` + the journal; cross-session resume reconstructs from on-disk green
  state (`SPEC.md`, plan checkboxes, green-lock transcripts).
- **Brake:** a convergence loop guarded on the composite score delta and an effort/cost ceiling.
- **Worktree isolation** for parallel builders/branches.
- **Living spec:** `acceptance.feature` is generated at intake and is the contract the test/coverage/
  fresh-eyes agents all consume — one file, not three drifting copies.
- **Experience base storage:** a versioned store *outside* any single project (default
  `~/.claude/forge/experience/`, namespaced by app-category), holding harvested components + their
  oracle scorecards + content hashes + dependency pins. Retrieval is a query agent; admission happens
  only on a shipped clean streak; every retrieved block is re-verified before reuse. A run flag
  disables it for clean-room builds.

## 7. Non-goals (v1)

- Non-web targets (mobile/desktop/CLI) — scope is web; the oracle is web-specific.
- Mid-run blocking gates — interaction is walk-away by design; steering is non-blocking only.
- A breadth-heavy tournament-of-whole-apps — search is layered+adaptive, not build-it-N-times.

## 8. Open questions (resolve during planning)

- `N` for clean-streak consecutive passes (2? 3?) and the composite-score convergence threshold.
- Default design-tournament N and architecture-candidate count.
- Notification channel mechanics (how the user is pinged on a detached run).
- Where the rolling status page is served from (preview deploy vs a local artifact).
- Exact composite-score weights and per-category pass thresholds.
- Experience-base admission bar (shipped vs merely-clean), retrieval matching strategy, and
  re-verification depth for harvested blocks.
- How two-way-door variations are implemented (feature-flag toggle in the delivered app) and how many
  are offered (cap at 1–2 to avoid combinatorial blow-up).
- Intent-drift detector cadence (every N integrations? per phase?).
