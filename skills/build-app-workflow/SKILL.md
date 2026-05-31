---
name: build-app-workflow
description: Build a complete app end-to-end using the DETERMINISTIC workflow engine instead of the main-loop orchestrator. Same 7 phases as 00-build-app (idea→PRD→design→canon→env→parallel execution→review→smoke) but run by a Workflow script, so orchestration is code (can't drift, can't write artifacts inline), subagent reports are schema-validated, builders are worktree-isolated, and every task is adversarially verified before merge. This skill bootstraps the bundled workflow into the project, runs tool-preflight + the interview (supervised) or applies autonomous defaults, then launches it. Use when the user says "build the app as a workflow", "run the deterministic builder", "build-app workflow", "use the workflow engine to build X", "parallel build with verify-before-merge", or wants the orchestrated build to run as a Workflow rather than the inline skill chain.
---

# build-app-workflow — bootstrap + interview wrapper for the deterministic builder

This skill ships a **Workflow** (`build-app.js`) inside the plugin and makes it usable in any repo.
Plugins cannot register workflows directly, so this skill **copies the bundled script into the
project's `.claude/workflows/`** (idempotent), then runs the human-facing parts a workflow can't do
on its own — **tool preflight** and **the interview** — and launches it.

The workflow vs. the `00-build-app` skill chain: identical phases and identical leaf-skill logic, but
the orchestrator is deterministic JS. That deletes the failure mode `00-build-app` spends ~200 lines
guarding against (the main agent "feeling qualified" and writing a PRD/page inline). Full rationale:
`references/architecture.md`.

> **Why a wrapper at all?** A Workflow runs detached — it **cannot** prompt the user mid-run. So the
> interview and approval checkpoints must happen in the main session, *here*, before/around the launch.

> **Claude Code only.** The `Workflow` tool is a Claude Code feature. In Codex (or any environment
> without it), this skill cannot run — use `00-build-app` instead, which does the same seven phases via
> the main-loop skill chain. If `Workflow` is unavailable when this skill is invoked, say so and route
> the user to `00-build-app`.

## Step 1 — Bootstrap the workflow into the project (idempotent)

Run this once per project. It locates the plugin-bundled script and copies it to `.claude/workflows/`
so `Workflow({name:'build-app'})` resolves. The `find` fallback covers environments where
`$CLAUDE_PLUGIN_ROOT` is not exported into the shell.

```bash
mkdir -p .claude/workflows
SRC="${CLAUDE_PLUGIN_ROOT:-/nonexistent}/skills/build-app-workflow/build-app.js"
if [ ! -f "$SRC" ]; then
  SRC="$(find "$HOME/.claude/plugins" -path '*autonomous-appbuilder*/skills/build-app-workflow/build-app.js' 2>/dev/null | sort -V | tail -1)"
fi
if [ -f "$SRC" ]; then
  cp "$SRC" .claude/workflows/build-app.js
  echo "✅ build-app workflow ready at .claude/workflows/build-app.js"
else
  echo "❌ could not locate bundled build-app.js — pass scriptPath to Workflow instead"
fi
```

If the copy fails, fall back to invoking the bundled file by absolute path:
`Workflow({ scriptPath: "<the SRC path printed above>", args })`.

## Step 2 — Tool preflight (hard blockers)

```bash
node --version   # ≥ 20  — blocker
pnpm --version   # ≥ 10  — blocker (default Next.js/Supabase stack)
git --version    #       — blocker
gh --version && gh auth status   # warn now; Phase 4 re-checks
```

**Guarantee a git repo with a born HEAD** — Phase 5 builds every task in an isolated `git worktree`,
and `git worktree add` fails against a repo with no commits ("unborn HEAD"). Do it now, in the main
session, before the detached workflow launches:

```bash
git rev-parse --git-dir >/dev/null 2>&1 || { git init -q && echo "✅ git initialized"; }
git rev-parse HEAD >/dev/null 2>&1 || {
  [ -f .gitignore ] || printf 'node_modules\n.env\n.env.local\n.env.*.local\n.vercel\n' > .gitignore
  git add -A && git commit -q -m "chore: build-app bootstrap" && echo "✅ initial commit (HEAD born → worktrees work)"
}
```

Also confirm a **browser-driving MCP** is connected (e.g. `chrome-devtools-mcp` or similar) — Phase 7
smoke needs it. Print a one-line readiness report. If any hard blocker is missing, stop and tell the
user how to install it; do not launch.

## Step 3 — Choose mode

- **Autonomous** (`gates=none`, or the user said "fully autonomous / don't ask me"): skip the
  interview. Optionally send one 5-minute soft-timeout context message, then launch in one shot.
- **Supervised** (default): run the interview (Step 4) and launch phase-by-phase with checkpoints
  (Step 5).

## Step 4 — The interview (supervised only)

Use `AskUserQuestion`. Map the 6 canonical intake fields into ≤4 questions (one call):

1. **Product type** — SaaS web app · static/docs · internal tool · CLI/library *(multiSelect)*
2. **Audience** — who is the primary user? *(expect free-text via "Other")*
3. **MVP must-dos** — the top 1–3 things it must do *(free-text)*
4. **Aesthetic + stack** — calm · playful · bold · institutional · agent's choice (+stack preference)

Anything skipped → the workflow applies `01-discover-idea`'s tier defaults and logs each pick to the
decision log. Collect the answers into an `interview` object:

```
interview = { productType, audience, mvp:[...], aesthetic, stack, constraints, language, pageType?, designPick? }
```

## Step 5 — Launch

Stamp a `runStamp` now (the script can't call `Date.now()`), e.g. `2026-05-29-1530`.

**Autonomous — one shot:**
```
Workflow({ name: 'build-app', args: {
  idea: "<verbatim idea>", gates: 'none', review: 'on', designN: 10,
  runStamp: '<stamp>', interview: { ... }
}})
```

**Supervised — checkpoint after each gated phase, then resume:**
```
// Phase 1 gate:
Workflow({ name:'build-app', args:{ idea:"...", gates:'default', stopAfterPhase:1, runStamp:'<stamp>', interview:{...} }})
// → returns { kind:'checkpoint', after_phase:1, prd:{...} }. Present the PRD summary; ask ok / redo:<fb> / abort.
// On "ok", resume (prior phases are cached, instant):
Workflow({ name:'build-app', resumeFromRunId:'<runId from the tool result>', args:{ ...same..., stopAfterPhase:2 }})
// Repeat for stopAfterPhase 2 (design gallery) and 3 (master plan). gates=all adds a 4 (env) gate.
// Then a final resume with stopAfterPhase:8 runs Phases 5→7 unattended.
```

On each checkpoint, present the returned summary plainly and use `AskUserQuestion` (or watch for a
direct edit) for approve / redo / abort — mirroring `00-build-app`'s 3 supervised gates.

## Step 6 — Report

When the workflow returns `{ done:true, summary, ... }`, relay its summary: phases run, PRs merged,
smoke verdict, local URL, and the decision-log path (`.ai/agent-logs/autonomous-decisions-<stamp>.md`)
in autonomous mode. If it returned a checkpoint instead, you're mid-supervised-run — continue Step 5.

## Args reference & architecture

See `references/architecture.md` for the full `args` table, the phase-by-phase execution shape, the
disjoint-set cohort packing, the merge-train contract, and the comparison against `00-build-app`.

## Relationship to the other skills

This skill **reuses** the leaf skills, it does not replace them: the workflow's Phase-1/2/3/4/7 agents
invoke `01-discover-idea`, `02-design-create-n-htmls`, `03-scaffold-ai-canon`, `04-bootstrap-env`,
`07-smoke-test-app`; Phase-5 builders follow `05-plan-executor`'s subagent contract; Phase-6 reviewers
follow `06-plan-reviewer`'s. It replaces only the two **orchestrators** (`00-build-app` wholesale and
`05-plan-executor`'s wave loop) with deterministic code. Use `00-build-app` when you want the
main-loop skill chain; use this when you want the same build run by the workflow engine.
