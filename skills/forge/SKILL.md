---
name: forge
description: Build a complete, beautiful, VERIFIED web app autonomously via the Forge workflow engine — walk-away mode. You do one excellent intake (it proposes a full spec you redline, builds a clickable prototype, captures a budget ceiling), then it runs detached for hours/days through a continuous closed verification loop and hands back a deployed app with courtroom-grade proof it works first-shot. Use when the user says "forge me an app", "build it and don't bother me", "I want a finished, verified app", "walk-away build", "build X and wake me when it's done", or wants a hands-off autonomous build with a hard first-shot guarantee.
---

# forge — pre-launch intake + launcher for the Forge workflow

Forge is a Workflow (`forge.js`, bundled in this skill). Plugins can't register workflows, so this
skill copies it into the project and runs the one thing a detached workflow cannot: the human intake.

> **Claude Code only.** The `Workflow` tool is a Claude Code feature. If it's unavailable (e.g. Codex),
> say so and route the user to `00-build-app`, which does a comparable build via the main-loop skill
> chain.

> **How Forge differs from `00-build-app` / `build-app`:** same destination (a working app), different
> contract. Forge is **walk-away + first-shot-verified**: one intake, then it runs unattended through a
> continuous closed verification loop (a 7-layer oracle drives every flow until a clean streak) and
> only hands back when it has proof. Full architecture: `references/architecture.md`.

## Step 1 — Bootstrap the workflow into the project (idempotent)

```bash
mkdir -p .claude/workflows .ai/forge
SRC="${CLAUDE_PLUGIN_ROOT:-/nonexistent}/skills/forge/forge.js"
if [ ! -f "$SRC" ]; then
  SRC="$(find "$HOME/.claude/plugins" -path '*autonomous-appbuilder*/skills/forge/forge.js' 2>/dev/null | sort -V | tail -1)"
fi
if [ -f "$SRC" ]; then
  cp "$SRC" .claude/workflows/forge.js && echo "✅ forge workflow ready at .claude/workflows/forge.js"
else
  echo "❌ could not locate bundled forge.js — pass scriptPath to Workflow instead"
fi
```

If the copy fails, launch by absolute path instead: `Workflow({ scriptPath: "<the SRC printed above>", args })`.

## Step 2 — Tool preflight (hard blockers)

```bash
node --version   # >= 20
pnpm --version   # >= 10
git --version
gh --version && gh auth status   # for repo + deploy
```

**Guarantee a git repo with a born HEAD** — the Build phase builds every unit in an isolated
`git worktree`, and `git worktree add` fails against a repo with no commits ("unborn HEAD"). This
runs in the main session (the detached workflow can't), so do it now, before launch:

```bash
git rev-parse --git-dir >/dev/null 2>&1 || { git init -q && echo "✅ git initialized"; }
git rev-parse HEAD >/dev/null 2>&1 || {
  [ -f .gitignore ] || printf 'node_modules\n.env\n.env.local\n.env.*.local\n.vercel\n' > .gitignore
  git add -A && git commit -q -m "chore: forge bootstrap" && echo "✅ initial commit (HEAD born → worktrees work)"
}
```

Also confirm a **browser-driving MCP** is connected (e.g. `chrome-devtools-mcp` or similar) — the oracle
drives every flow in a real browser. Print a one-line readiness report; stop on any hard blocker.

## Step 3 — The intake (react, don't author)

This is the ONLY human touchpoint — make it count.

1. **Research** any reference site/URL the user names; pull brand/aesthetic cues.
2. **Propose a complete, opinionated spec** (don't interrogate). Use `AskUserQuestion` to let them
   *redline* it — purpose, primary users, the 2–5 must-have flows, data, integrations, aesthetic,
   off-limits, deploy creds (optional), notify channel, the north-star sentence.
3. Write `.ai/forge/SPEC.md` (the contract) and `.ai/forge/acceptance.feature` (Gherkin scenarios —
   the single source of truth for tests + requirement coverage + acceptance).
4. Generate a **clickable static prototype** (3–4 key screens, throwaway HTML) and show it.
5. Capture an **effort ceiling** (time/cost) and the notify channel. Seed an empty `.ai/forge/STEERING.md`.
6. Present SPEC + prototype for **one sign-off**. That sign-off is the launch button — there are no
   mid-run gates (walk-away).

## Step 4 — Launch (detached)

Stamp a `runStamp` (the script can't call `Date.now()`), then:

```
Workflow({ name: 'forge', args: {
  runStamp: '<YYYY-MM-DD-HHMM>',
  specPath: '.ai/forge/SPEC.md',
  acceptancePath: '.ai/forge/acceptance.feature',
  steeringPath: '.ai/forge/STEERING.md',
  creds: <true if deploy creds provided>,
  deploy: '<prod|local>',
  designN: 6,
  cleanStreakN: 2
}})
```

Tell the user: it's running detached; they can peek via `/workflows` or the rolling preview URL once
the tracer bullet is live, drop notes into `.ai/forge/STEERING.md` anytime (folded in at milestones),
and you'll notify them on completion.

## Step 5 — On completion

The workflow returns `{ done:true, url, report, summary }`. Notify the user via their chosen channel
with the live URL + the `report` path (`.ai/forge/DELIVERY.md`). Offer **one free revision round** (a
free-form tweak re-runs just that slice through the oracle).

## Resume

Killed mid-run? Re-launch with `resumeFromRunId` (same session) or just re-invoke this skill — the
workflow's detect phase reconstructs the entry point from on-disk green state. `args.startFrom` /
`args.stopAfter` force or bound the phase range for debugging.

## Args reference

`references/architecture.md` documents every `arg` and the phase-by-phase execution shape.
