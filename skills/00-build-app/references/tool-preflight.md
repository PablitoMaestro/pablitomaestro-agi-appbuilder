# Tool Preflight — Universal vs Deferred Checks

The orchestrator's Step 0.5. Runs before Phase 1 so the agent fails fast on missing-tool blockers instead of discovering them 30+ minutes into the run.

## Rule of thumb

- **Universal checks happen now** (Step 0.5): tools every greenfield run needs regardless of stack pick.
- **Stack-specific checks deferred** to `04-bootstrap-env`'s Step 1 preflight (which knows the stack).
- **MCP server checks happen now**: catching a missing MCP at Step 0.5 lets the agent surface it; catching it at Phase 7 means the smoke test silently degrades.

## Universal checks (run now)

| Check | How | Critical? | Action if missing |
|---|---|---|---|
| `node --version` ≥ 20 | shell | yes | Hard block — ask user to install Node 20+ |
| `pnpm --version` ≥ 10 | shell | yes (default stack) | Hard block — `npm i -g pnpm@latest` |
| `git --version` | shell | yes | Hard block — install git |
| `gh --version` + `gh auth status` | shell | warn | Warn now; Phase 4 re-prompts if still unauth'd |
| A browser-driving MCP available (`chrome-devtools-mcp` or similar — used by Phase 7 to launch the app, capture console + network + take screenshots) | check the runtime's MCP server list | yes | Hard block — Phase 7 smoke depends on it; user installs via the runtime's MCP-add command |
| Working dir is a git repo with a born HEAD | `git rev-parse --git-dir` + `git rev-parse HEAD` | yes (worktrees) | Phase 5 builds each task in a `git worktree`, which can't fork from an unborn HEAD. If not a repo: `git init`. If a repo with zero commits: write a `.gitignore` and make an initial commit. **Autonomous mode auto-inits** (log it); supervised mode does it after a one-line heads-up (no need to block on a reply — it's non-destructive). |

## Stack-specific checks (deferred to Phase 4's preflight)

These ONLY make sense once the stack is picked (in Phase 1's PRD):
- `docker info` running — only needed when stack uses Supabase local
- `npx supabase --version` — only needed for Supabase stacks
- `npx vercel --version` + `vercel whoami` — only needed when deploying to Vercel
- Stack's bundler / build tool — `bun --version`, `cargo --version`, etc.

`04-bootstrap-env`'s existing Step 1 preflight already covers these. Don't duplicate.

## MCP server check details

The runtime (Claude Code, Codex, etc.) exposes installed MCP servers via its config. The orchestrator should check:
1. Is a browser-driving MCP listed in available MCP servers? `chrome-devtools-mcp` is the recommended one (drives Chrome over CDP — captures console, network, DOM, screenshots), but any equivalent that supports DOM interaction + console/network capture works.
2. (Optional, recommended) `supabase` MCP — speeds up Phase 5 schema work
3. (Optional, recommended) `vercel` MCP — speeds up Phase 4 + deploy

Method: probe by attempting to invoke a no-op tool (e.g., `mcp__chrome-devtools-mcp__list_pages` with no args, or the equivalent on whichever browser MCP is installed) and catching the "tool not available" error vs the "no pages open" error. Tool-not-available across all known browser-MCP namespaces means no browser MCP is installed.

If no browser MCP is available: hard block with message:
> Phase 7 smoke test requires a browser-driving MCP (drives a real browser to launch the app and verify it works end-to-end). The recommended one is `chrome-devtools-mcp`. Install with your runtime's MCP-add command (e.g., `claude mcp add chrome-devtools-mcp` in Claude Code, or the equivalent in Codex / other agent runtimes). Any equivalent browser MCP that supports DOM + console + network + screenshots works too.
> Then re-run the orchestrator.

## Readiness report format

Print one structured block. Color codes are optional but help skim:

```
**Tool preflight — <YYYY-MM-DD HH:MM>**

✅ node 20.11.0
✅ pnpm 10.4.0
✅ git 2.45.1
✅ chrome-devtools-mcp (browser MCP — or similar)
⚠️  gh — not authenticated (`gh auth login` deferrable to Phase 4)
✅ git repo with born HEAD (worktree-ready) — or "git initialized + initial commit made"

Status: ready (1 warning, 0 blockers)
```

If any blockers:

```
❌ docker — not running (required if stack uses Supabase local — DEFERRED, will re-check at Phase 4)
❌ no browser MCP installed (`chrome-devtools-mcp` or similar required for Phase 7 smoke)
❌ pnpm — not installed (>= 10 required for default Next.js+Supabase stack)

Status: NOT READY — 1 hard blocker (no browser MCP). Cannot proceed.
Resolution: install a browser-driving MCP via your runtime's MCP-add command (e.g., `claude mcp add chrome-devtools-mcp` or the Codex equivalent), then re-run.
```

## Modes

**Supervised mode:**
- Print the report. Wait for user reply.
- "ok" / no reply within 60 s → proceed if no hard blockers.
- "abort" → stop here.

**Autonomous mode:**
- Print the report (also append to `.ai/agent-logs/autonomous-decisions-<date>.md`).
- No hard blockers → proceed automatically.
- Hard blocker present → pause and write a "HARD BLOCK" entry to the decision log; do NOT proceed.

## Phase 0 task update

When preflight passes, the orchestrator flips master-plan task `0.1 Tool preflight` to `[x]`. If the master plan doesn't exist yet (first run), the orchestrator notes "preflight green" and Phase 1 (`01-discover-idea`) creates the master plan with `0.1 → [x]` pre-filled.

## What this is NOT

- ❌ A full system audit. Don't check disk space, RAM, OS version unless it's a known blocker.
- ❌ A network reachability test. Don't ping every API the app might use. That's runtime, not preflight.
- ❌ A version-pinning enforcer. Check minimums; users may run newer versions fine.
- ❌ Stack-specific. Anything that varies by stack belongs in `04-bootstrap-env`'s preflight.

## Why this lives in the orchestrator (not a separate sub-skill)

Tool preflight is small (~50 lines of checks), runs in main context, and produces a one-line summary. Promoting it to its own sub-skill (`00.5-verify-tools` or similar) adds an indirection level for very little benefit. Keep it inline in `00-build-app/SKILL.md` Step 0.5.

The check logic itself can be a shell one-liner per tool — no need for elaborate scripting.
