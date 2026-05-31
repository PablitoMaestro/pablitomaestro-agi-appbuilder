# Changelog

All notable changes to this plugin will be documented here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning is [SemVer](https://semver.org/spec/v2.0.0.html).

## [0.3.2] — 2026-05-31

### Fixed

- **Worktree isolation now has a guaranteed git repo to work in.** The build flows (`forge` Build phase, `build-app-workflow` Phase 5, `05-plan-executor`) dispatch every task with `git worktree` isolation, but nothing guaranteed the project was a git repo with a *born HEAD* — `git worktree add` fails against a repo with zero commits ("unborn HEAD"), and a framework CLI like `create-next-app` would silently `git init` *inside* `apps/web` (wrong git root). Added a git guarantee at every layer: the `forge` + `build-app-workflow` SKILL preflights now `git init` + make an initial commit in the main session before launch; the workflow scripts repeat it in the foundation/bootstrap and resume prompts (belt-and-suspenders for direct-`scriptPath` launches); `04-bootstrap-env` gained a universal **Phase 3.0** that initializes git at the repo root *before* scaffolding, and the Next.js + Vite recipes now `git init` + commit the skeleton at the monorepo root so the git root is never a subdir; `00-build-app`'s tool-preflight and `05-plan-executor`'s convention-detection were updated to match (autonomous mode auto-inits — it's non-destructive).

### Changed

- **Vercel deploys now also push to a private GitHub repo and connect it for auto-deploy, when possible.** `forge`'s Deploy phase and `04-bootstrap-env`'s remote provisioning now wire source-control-backed CI deploy: create a **private** GitHub repo (`gh repo create --private`), then `vercel link` + `vercel git connect` so every push auto-deploys (prod on `main`, preview on branches). Provisioning order is GitHub-first so Vercel's git integration can read the repo's `origin` remote. Degrades gracefully — if `gh`/`vercel` auth is absent, it falls back to a direct `vercel --prod` (or local) and logs the unconnected gap instead of blocking the run. Applied across the Next.js, Vite, and Astro recipes.

## [0.3.1] — 2026-05-29

### Fixed

- **Workflow args propagation** (`forge` + `build-app-workflow`). A live smoke run surfaced that the `Workflow` runtime can hand the `args` global to a script as a **JSON string** rather than a parsed object (confirmed via a probe: `typeof args === 'string'`). The scripts assumed `const A = args || {}` was an object, so every parameter silently fell back to its default (e.g. `forge` ran with `designN` 6 instead of 2 and ignored `stopAfter`, making a bounded run unbounded). Both workflows now parse defensively: `const A = typeof args === 'string' ? JSON.parse(args) : (args || {})`. Added a regression test in `skills/forge/test/` that passes `args` as a JSON string and asserts the values take effect. This class of bug is invisible to the mock-agent harness (which injects `args` directly) — it only appears across the real launch boundary, which is exactly what the live smoke validated.

## [0.3.0] — 2026-05-29

### Added

- `forge` skill — a second, clean-slate **Workflow** (`skills/forge/forge.js`) for a *walk-away* autonomous web-app build: one excellent pre-launch intake (react-don't-author spec + Gherkin `acceptance.feature` + clickable prototype + effort ceiling + one sign-off), then it runs detached for hours/days through a **continuous closed verification loop** and hands back a deployed app with courtroom-grade proof it works first-shot. Differs from `build-app`/`00-build-app` in contract, not destination: verification wraps every unit of work (a 7-layer oracle — static, tests, runtime, quality, security/red-team, desirability/fresh-eyes, prod — drives every flow until a clean streak of `N`), with a tracer-bullet first milestone, incremental rolling oracle (test-impact analysis), trustworthy-green (tests authored from the spec + mutation-checked + determinism harness), a beauty loop governed by a convergence brake, and journal-based resume. Includes a `vm`-based mock-agent test harness (`skills/forge/test/`) that validates the dispatch sequence without spawning agents (13 tests). Deferred to v2: cross-run experience base, live toggleable variations. Claude-Code-only (needs the `Workflow` tool); Codex routes to `00-build-app`. Design spec: `docs/superpowers/specs/2026-05-29-forge-app-builder-design.md`; plan: `docs/superpowers/plans/2026-05-29-forge-app-builder-workflow.md`.

## [0.2.0] — 2026-05-29

### Added

- `build-app-workflow` skill — bundles a deterministic **Workflow** (`skills/build-app-workflow/build-app.js`) that runs the same seven phases as `00-build-app` but with the orchestration expressed as code instead of a main-loop agent. Because a workflow script can only call `agent()` (never write artifacts inline), it structurally eliminates the inline-drift failure mode that `00-build-app`'s Compliance Contract + Red-flags table + Step-6 self-audit exist to guard against. It also adds schema-validated subagent reports (no `=== SUBAGENT REPORT ===` text parsing), worktree-isolated parallel builders, an **adversarial verifier before every merge**, a code-owned dependency-ordered merge train, and journal-based resume. Plugins can't register workflows directly, so the skill copies the bundled script into the project's `.claude/workflows/` on first use, then runs tool-preflight + the interview (a workflow can't prompt mid-run) and launches it — supervised (phase-by-phase via `stopAfterPhase` + `resumeFromRunId`) or autonomous (`gates=none`). Complements `00-build-app`; does not replace it. Architecture + args reference in `skills/build-app-workflow/references/architecture.md`.

### Changed

- Marketplace catalog extracted to dedicated repo [`PablitoMaestro/pablitomaestro-agi-marketplace`](https://github.com/PablitoMaestro/pablitomaestro-agi-marketplace). The plugin repo no longer contains `.claude-plugin/marketplace.json`; users now install via `/plugin marketplace add PablitoMaestro/pablitomaestro-agi-marketplace` then `/plugin install autonomous-appbuilder@pablitomaestro-agi-marketplace`.

### Removed

- Hooks layer (`hooks/hooks.json`) and all references to it across `README.md`, `INSTALL.md`, `skills/README.md`, `skills/00-build-app/SKILL.md`, and `skills/00-build-app/references/agent-logs-readme.md`. The orchestrator's Step 6 self-audit verifies compliance against message history + master-plan checkboxes + on-disk task cards, so the `hooks-<date>.jsonl` firehose and `Stop`-hook audit summary were observability-only, not load-bearing. Removing them simplifies install (no `/hooks` reload caveat) and drops a Claude-Code-only feature that didn't work in Codex.

## [0.1.0] — 2026-05-04

### Added

- Seven composable skills under `skills/`:
  - `00-build-app` — orchestrator (7 phases, 2 modes, 3 strategic checkpoints)
  - `01-discover-idea` — `.ai/PRD.md` + master-plan stub + `CLAUDE.md` skeleton
  - `02-design-create-n-htmls` — N parallel HTML design explorations
  - `03-scaffold-ai-canon` — `.ai/` planning docs + master-plan with Waves table
  - `04-bootstrap-env` — local stack boots green; `.env.local` populated
  - `05-plan-executor` — per-task subagent dispatch with worktree, 3-tier tests, simplify pass, PR-merge-to-main
  - `06-plan-reviewer` — per-`[x]`-task audit subagents, surgical fixes
  - `07-smoke-test-app` — 4 narrow runtime gates
- Two slash commands: `/00-git-push`, `/00-git-merge-PR`
- Hooks layer (`hooks/hooks.json`) — observability for `Skill`, `Agent`, canonical-doc edits, `git`-ops; emits one-line audit summary on `Stop` (Claude Code only)
- Cross-tool packaging:
  - `.claude-plugin/plugin.json` + `.claude-plugin/marketplace.json` (Claude Code)
  - `.codex-plugin/plugin.json` (Codex)
  - Shared `skills/` directory (identical SKILL.md format for both platforms)
  - `.claude/skills` and `.agents/skills` symlinks for dev-mode usage
- Universal contracts baked into every skill: invocation contract, test-coverage contract (unit + integration + e2e with whitelisted skip reasons), worktree+PR contract, granularity contract (1 task = 1 agent), required `simplify` / `frontend-design:frontend-design` invocations inside subagents
- Auto-deployable `.ai/agent-logs/README.md` (template at `skills/00-build-app/references/agent-logs-readme.md`, idempotently copied at Step 0.5 of every run)
- Documentation: `README.md`, `INSTALL.md` (3 install paths: Claude marketplace / Codex manual / dev mode), `LICENSE` (MIT)

[Unreleased]: https://github.com/PablitoMaestro/autonomous-appbuilder/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/PablitoMaestro/autonomous-appbuilder/releases/tag/v0.1.0
