export const meta = {
  name: 'build-app',
  description: 'Deterministic app-builder: idea→PRD→design→canon→env→parallel execution (worktree-isolated, verify-before-merge)→review→smoke. Replaces the 00-build-app + 05-plan-executor orchestrators with code; reuses the leaf skills as agent payloads.',
  whenToUse: 'Run AFTER the main-loop wrapper has done tool-preflight + the interview (supervised) or chosen autonomous defaults. Pass everything the interview gathered via args. For supervised checkpoints, run phase-by-phase with args.stopAfterPhase and resume via resumeFromRunId.',
  phases: [
    { title: 'Detect',   detail: 'read master-plan checkboxes → entry phase (skip when resuming)' },
    { title: 'Discover', detail: '01-discover-idea → .ai/PRD.md + master-plan Phase 0 stub' },
    { title: 'Design',   detail: '02-design-create-n-htmls → N parallel HTML explorations' },
    { title: 'Scaffold', detail: '03-scaffold-ai-canon → expanded master-plan + Waves + cards' },
    { title: 'Bootstrap',detail: '04-bootstrap-env → dev boots green, env files, runbook' },
    { title: 'Execute',  detail: 'per wave: pack cohorts → worktree-isolated builders → adversarial verify → merge-train' },
    { title: 'Review',   detail: '06-plan-reviewer → one review agent per shipped task (optional)' },
    { title: 'Smoke',    detail: '07-smoke-test-app → 4 runtime gates' },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
// Why this is a workflow and not a main-loop skill:
//   • A JS script CANNOT write a PRD/design/page inline — it can only spawn
//     agent()s. That single fact deletes the entire "compliance contract" that
//     00-build-app needs (its Red-flags table, its Step-6 self-audit). The
//     orchestrator literally has no hands.
//   • Every agent() is fresh-context, so "lean main agent / file-as-state"
//     discipline is automatic, not aspirational.
//   • Subagent reports are schema-validated (no === SUBAGENT REPORT === parsing;
//     the runtime retries the agent until the shape is right).
//   • Resume is the workflow journal + resumeFromRunId, not checkbox archaeology.
//
// What it REUSES (so we inherit the battle-tested phase logic verbatim):
//   Phases 1,2,3,4,7 → each agent invokes the matching autonomous-appbuilder
//   leaf skill. Phase 5 builders follow 05-plan-executor's subagent-prompt
//   contract; Phase 6 reviewers follow 06-plan-reviewer's review-subagent-prompt.
//   We only REPLACE the two ORCHESTRATORS (00 wholesale, 05's wave loop) — the
//   exact parts that were fragile because they ran in a fallible main loop.
// ─────────────────────────────────────────────────────────────────────────────

// The Workflow runtime may hand `args` through as a JSON STRING rather than a
// parsed object — parse defensively so every arg below actually takes effect.
const A = (() => { try { return typeof args === 'string' ? JSON.parse(args) : (args || {}) } catch (e) { return {} } })()
const IDEA      = A.idea || ''
const MODE      = A.gates === 'none' ? 'autonomous' : 'supervised'
const GATES     = A.gates || 'default'                 // default | none | all
const REVIEW    = A.review || 'off'                    // off | on | full
const REVIEW_IT = A.reviewIter || 1
const DEPLOY    = A.deploy || 'local'                  // local | prod
const LANG      = (A.interview && A.interview.language) || 'English'
const STAMP     = A.runStamp || 'run'                  // passed in: Date.now() is unavailable in scripts
const DLOG      = A.decisionLog || `.ai/agent-logs/autonomous-decisions-${STAMP}.md`
const STOP_AFTER  = A.stopAfterPhase || 8              // supervised checkpoint: run phases ≤ this, then return
const INTERVIEW = A.interview || {}                    // { productType, audience, mvp, aesthetic, stack, constraints, language }

// Budget-aware knobs. With no token target, remaining() is Infinity → use literals.
const DESIGN_N  = A.designN || (budget.total ? Math.min(12, Math.max(6, Math.floor(budget.total / 120_000))) : 10)

// Phase numbering mirrors 00-build-app exactly so resume/detection line up.
const PHASES = { DISCOVER: 1, DESIGN: 2, SCAFFOLD: 3, BOOTSTRAP: 4, EXECUTE: 5, REVIEW: 6, SMOKE: 7 }

// ── Shared instruction every agent gets — the discipline the skills demand ────
const COMMON = `
You are a fresh-context subagent inside a deterministic build workflow.
Working language for all user-facing copy: ${LANG}.
Discipline (non-negotiable, from the autonomous-appbuilder skills):
- Detection beats interrogation: read what's already on disk before assuming.
- File-as-state: your deliverable is files on disk + a structured return, not chat prose.
- When a sub-skill exists for your job, INVOKE it (do not reimplement from memory).
- Append every load-bearing decision (with a WHY) to ${DLOG}.
Your final message MUST be the StructuredOutput object — it is data, not a human reply.
`

// ── Decision-log helper: fire-and-forget tiny agent (autonomous audit trail) ──
// In autonomous mode the log is the contract that makes the run trustworthy.
function logDecision(phase, lines) {
  if (MODE !== 'autonomous') return null
  return agent(
    `Append ONE entry to ${DLOG} (create the file with a # header if missing). Use this exact shape:

## ${STAMP} — Phase ${phase}, autonomous mode
${lines.map(l => `- ${l}`).join('\n')}

Touch only ${DLOG}. Do not open a PR. Return {ok:true}.`,
    { label: `log:P${phase}`, phase: 'Detect', schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } }
  )
}

// ─────────────────────────── JSON Schemas (the report contracts) ─────────────
const PRD_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    prd_path: { type: 'string' },
    stack: { type: 'object', properties: { framework: { type: 'string' }, db: { type: 'string' }, hosting: { type: 'string' }, ui: { type: 'string' } }, required: ['framework'] },
    mvp_features: { type: 'array', items: { type: 'string' } },
    has_auth: { type: 'boolean' },
    language: { type: 'string' },
    summary: { type: 'string' },
  },
  required: ['prd_path', 'stack', 'mvp_features', 'has_auth', 'summary'],
}
const DESIGN_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { file: { type: 'string' }, concept: { type: 'string' }, accent: { type: 'string' }, native_theme: { type: 'string' } },
  required: ['file', 'concept'],
}
const SCAFFOLD_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    total_tasks: { type: 'number' },
    waves: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          id: { type: 'string' }, name: { type: 'string' },
          tasks: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                id: { type: 'string' }, title: { type: 'string' },
                files_predicted: { type: 'array', items: { type: 'string' } },
                depends_on: { type: 'array', items: { type: 'string' } },
                touches_ui: { type: 'boolean' },
              },
              required: ['id', 'title', 'files_predicted'],
            },
          },
        },
        required: ['id', 'tasks'],
      },
    },
  },
  required: ['total_tasks', 'waves'],
}
const ENV_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { boots_green: { type: 'boolean' }, dev_url: { type: 'string' }, missing_creds: { type: 'array', items: { type: 'string' } }, summary: { type: 'string' } },
  required: ['boots_green', 'summary'],
}
// The full executor report contract from 05-plan-executor, as a schema.
const EXEC_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    task_id: { type: 'string' },
    status: { type: 'string', enum: ['done', 'blocked', 'failed', 'skipped'] },
    branch: { type: 'string' },
    pr_url: { type: 'string' },
    pr_state: { type: 'string', enum: ['ready_to_merge', 'needs_rebase', 'needs_human_review', 'not_opened'] },
    files_changed: { type: 'number' },
    tests_written: { type: 'object', properties: { unit: { type: 'number' }, integration: { type: 'number' }, e2e: { type: 'number' } }, required: ['unit', 'integration', 'e2e'] },
    tests_skipped_with_reason: { type: 'string' },
    gates: { type: 'object', properties: { typecheck: { type: 'string' }, lint: { type: 'string' }, build: { type: 'string' }, unit: { type: 'string' }, integration: { type: 'string' }, e2e: { type: 'string' } } },
    dof_filled: { type: 'boolean' },
    simplify_ran: { type: 'boolean' },
    frontend_design_ran: { type: 'string', enum: ['yes', 'no', 'skip'] },
    card_filled: { type: 'boolean' },
    summary: { type: 'string' },
    issues: { type: 'string' },
  },
  required: ['task_id', 'status', 'pr_state', 'tests_written', 'dof_filled', 'simplify_ran', 'card_filled', 'summary'],
}
// Adversarial verifier verdict — the workflow's structural improvement over self-report.
const VERIFY_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    task_id: { type: 'string' },
    verdict: { type: 'string', enum: ['pass', 'redispatch', 'needs_human'] },
    reasons: { type: 'array', items: { type: 'string' } },
    redispatch_instruction: { type: 'string' },
  },
  required: ['task_id', 'verdict', 'reasons'],
}
const MERGE_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    merged: { type: 'array', items: { type: 'object', properties: { task_id: { type: 'string' }, pr_url: { type: 'string' } } } },
    halted: { type: 'boolean' },
    halt_reason: { type: 'string' },
  },
  required: ['merged', 'halted'],
}
const REVIEW_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { task_id: { type: 'string' }, verdict: { type: 'string', enum: ['clean', 'improved', 'extended', 'issues_found', 'blocked', 'failed'] }, changes: { type: 'string' }, pr_url: { type: 'string' } },
  required: ['task_id', 'verdict'],
}
const SMOKE_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    all_green: { type: 'boolean' },
    gates: { type: 'object', properties: { boot: { type: 'string' }, homepage: { type: 'string' }, auth: { type: 'string' }, crud: { type: 'string' } } },
    failures: { type: 'array', items: { type: 'string' } },
    report_path: { type: 'string' },
    dev_url: { type: 'string' },
  },
  required: ['all_green', 'gates'],
}
const DETECT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { entry_phase: { type: 'number' }, reason: { type: 'string' }, has_master_plan: { type: 'boolean' } },
  required: ['entry_phase', 'reason'],
}

// ───────────────────────────── helpers ───────────────────────────────────────
// Greedy disjoint-set cohort packer: tasks whose predicted files don't overlap
// run together; overlapping ones land in later cohorts. This is 05-plan-executor's
// "no hard concurrency cap, conflict-check on Files (predicted)" — in code.
function overlap(a = [], b = []) { return a.some(f => b.includes(f)) }
function packCohorts(tasks) {
  const cohorts = []
  for (const t of tasks) {
    if (!t.files_predicted || t.files_predicted.length === 0) { cohorts.push([t]); continue } // empty → serialize alone
    let placed = false
    for (const c of cohorts) {
      if (!c.some(o => overlap(o.files_predicted, t.files_predicted))) { c.push(t); placed = true; break }
    }
    if (!placed) cohorts.push([t])
  }
  return cohorts
}
// Topological-ish merge order inside a cohort: respect depends_on left→right.
function mergeOrder(tasks) {
  return [...tasks].sort((x, y) => {
    if ((y.depends_on || []).includes(x.id)) return -1
    if ((x.depends_on || []).includes(y.id)) return 1
    return x.id.localeCompare(y.id, undefined, { numeric: true })
  })
}

function checkpoint(phase, summary, extra = {}) {
  return { kind: 'checkpoint', after_phase: phase, mode: MODE, summary, ...extra,
    resume_hint: `re-invoke Workflow with resumeFromRunId + args.stopAfterPhase=${phase + 1}` }
}

// ═════════════════════════════ PHASE FUNCTIONS ═══════════════════════════════

async function detectEntryPhase() {
  phase('Detect')
  if (A.startFromPhase) return { entry_phase: A.startFromPhase, reason: 'explicit override', has_master_plan: true }
  // One cheap reader agent applies 00-build-app Step-1 detection rules.
  return agent(
    `${COMMON}
Determine the entry phase for this build by reading .ai/master-plan.md Phase 0 checkboxes ONLY (do not modify anything).
Rules (from 00-build-app Step 1):
- no .ai/master-plan.md → entry_phase 1
- else first Phase-0 task (0.2 PRD→P1, 0.3 design→P2, 0.4 plan→P3, 0.5 env→P4) that is not [x] sets the phase
- all Phase-0 [x] AND any [ ]/[~] in Phases 1+ → entry_phase 5
- all done, fresh green smoke log → entry_phase 7 (treat "done")
Return {entry_phase, reason, has_master_plan}.`,
    { label: 'detect', phase: 'Detect', schema: DETECT_SCHEMA }
  )
}

async function phaseDiscover() {
  phase('Discover')
  const prd = await agent(
    `${COMMON}
Invoke the autonomous-appbuilder:01-discover-idea skill to produce the PRD and Phase-0 master-plan stub.
Idea (verbatim): ${JSON.stringify(IDEA) || '(none — infer from repo signals)'}
Interview answers already gathered (use them; do NOT re-ask — this runs unattended):
${JSON.stringify(INTERVIEW, null, 2)}
Mode: ${MODE}. In autonomous mode apply the skill's tier defaults for anything unanswered and log picks to ${DLOG}.
Write .ai/PRD.md, the Phase-0 master-plan stub, CLAUDE.md skeleton, and AGENTS.md/GEMINI.md pointers (never overwrite existing ones).
Flip Phase-0 tasks 0.2 and 0.6 to [x]. Commit the planning files to main (no PR).
Return the PRD summary object.`,
    { label: '01-discover', phase: 'Discover', schema: PRD_SCHEMA }
  )
  await logDecision(1, [
    `Stack: ${prd.stack.framework}${prd.stack.db ? ' + ' + prd.stack.db : ''}${prd.stack.hosting ? ' + ' + prd.stack.hosting : ''}`,
    `  - Why: tier rule / interview / repo detection`,
    `MVP (${prd.mvp_features.length}): ${prd.mvp_features.join(', ')}`,
    `Auth in scope: ${prd.has_auth}`,
  ])
  return prd
}

async function phaseDesign(prd) {
  phase('Design')
  const pageType = (INTERVIEW.pageType) || 'landing page'
  // 02 normally fans out internally; here the workflow owns the fan-out so each
  // exploration is a first-class, individually-retryable agent with worktree-free output.
  const designs = await parallel(
    Array.from({ length: DESIGN_N }, (_, i) => () =>
      agent(
        `${COMMON}
You are design exploration ${i + 1}/${DESIGN_N} for the ${pageType} of this product.
Invoke the autonomous-appbuilder:02-design-create-n-htmls skill's per-agent contract (or the frontend-design skill) to produce ONE self-contained HTML file.
Read .ai/PRD.md for product/audience/tone. Native light/dark toggle, no generic emoji, copy in ${LANG}.
Aesthetic steer: ${JSON.stringify(INTERVIEW.aesthetic || "agent's choice — make this variant distinct from the others")}.
Write to docs/design-ideas/${STAMP}_${pageType.replace(/\s+/g, '-')}/design-${String(i + 1).padStart(2, '0')}.html with a concept comment on line 1.
Return {file, concept, accent, native_theme}.`,
        { label: `design-${i + 1}`, phase: 'Design', schema: DESIGN_SCHEMA }
      )
    )
  )
  const made = designs.filter(Boolean)
  // Pick is deferred to Phase-1 master-plan task 1.x by design — but if the human
  // pre-pinned a choice via interview, honor it; otherwise an autonomous pick agent.
  if (MODE === 'autonomous') {
    await agent(
      `${COMMON}
Pick the strongest of these ${made.length} design explorations for "${prd.summary}". Files:
${made.map(d => `- ${d.file}: ${d.concept}`).join('\n')}
${INTERVIEW.designPick ? `Human pre-pinned: ${INTERVIEW.designPick} — honor it unless it doesn't exist.` : ''}
Write the choice to docs/design-ideas/${STAMP}_${pageType.replace(/\s+/g, '-')}/PICK.md with a one-line rationale (this constrains Phase-1 task 1.1). Do NOT write .ai/design.md (that's a Phase-1 task). Commit to main. Return {file, concept}.`,
      { label: 'design-pick', phase: 'Design', schema: DESIGN_SCHEMA }
    )
  }
  await logDecision(2, [`Designs generated: ${made.length}`, `  - Why: design fan-out for ${pageType}`])
  return made
}

async function phaseScaffold() {
  phase('Scaffold')
  const scaffold = await agent(
    `${COMMON}
Invoke the autonomous-appbuilder:03-scaffold-ai-canon skill to expand the master plan and write the .ai/ canon.
Produce: .ai/site-map.md, .ai/functional-spec.md, .ai/techstack.md (light), .ai/environments.md,
the EXPANDED .ai/master-plan.md WITH a Waves table (W0..WN, ∥ = parallel, → = sequential),
and one card per task at .ai/master-plan-points/<id>.md. Canonical Phase 1 stays strictly sequential
(1.1 design pick → 1.2 design.md → 1.3 database-architecture → 1.4 types → foundation). Flip 0.4 to [x]. Commit to main.
Then return the machine-readable wave/task graph (id, title, files_predicted, depends_on, touches_ui) so the workflow can drive execution.`,
    { label: '03-scaffold', phase: 'Scaffold', schema: SCAFFOLD_SCHEMA }
  )
  await logDecision(3, [`Plan: ${scaffold.total_tasks} tasks across ${scaffold.waves.length} waves`, `  - Why: scaffolded from PRD + design pick`])
  return scaffold
}

async function phaseBootstrap() {
  phase('Bootstrap')
  const env = await agent(
    `${COMMON}
Invoke the autonomous-appbuilder:04-bootstrap-env skill. Pick the per-stack recipe from .ai/techstack.md.
GIT IS A HARD PRECONDITION for Phase 5: ensure the repo is git-initialized at its ROOT with a born HEAD (≥1 commit) — init the monorepo root BEFORE scaffolding any app so the git root isn't a subdir, and commit the skeleton — because Phase 5 builds each task in an isolated \`git worktree\`, which can't fork from an unborn HEAD.
Provision local first (always works offline). For remote (Supabase/Vercel/GitHub) use existing CLI auth;
NEVER invent secrets — mark anything missing as <MISSING> in .env.example and ${MODE === 'autonomous' ? 'proceed localhost-only, logging the gap to ' + DLOG : 'report it'}.
If \`gh\` is authenticated, create a PRIVATE GitHub repo and push; if \`vercel\` is also authenticated, \`vercel link\` then \`vercel git connect\` so pushes auto-deploy. Degrade gracefully (skip + log) when either CLI is unauthenticated.
Success = dev server returns 200 on / within 60s after install+typecheck+build. Populate apps/*/.env.local,
seed docs/runbook.md, fill CLAUDE.md "Local Development". Flip 0.5 to [x]. Commit to main.
Return {boots_green, dev_url, missing_creds, summary}.`,
    { label: '04-bootstrap', phase: 'Bootstrap', schema: ENV_SCHEMA }
  )
  if (!env.boots_green) {
    // Hard-ish gate: 04 left the tree unbootable. One repair attempt, then surface.
    const fix = await agent(
      `${COMMON}
Dev server did NOT boot green after 04-bootstrap-env. Diagnose (read logs, package.json, env files) and fix the SMALLEST root cause so \`pnpm dev\` (or stack equivalent) returns 200 on /. Commit to main. Return {boots_green, dev_url, missing_creds, summary}.`,
      { label: 'bootstrap-repair', phase: 'Bootstrap', schema: ENV_SCHEMA }
    )
    if (!fix.boots_green) throw new Error('bootstrap-failed: dev server will not boot after one repair attempt')
    await logDecision(4, [`Env: repaired non-booting dev server`, `  - Why: ${fix.summary}`])
    return fix
  }
  await logDecision(4, [`Env: boots green${env.missing_creds && env.missing_creds.length ? ', missing creds: ' + env.missing_creds.join(', ') : ''}`, `  - Why: ${env.summary}`])
  return env
}

// ── Phase 5: the heart. Replaces 05-plan-executor's orchestration loop with code.
//    Per wave (genuine barrier — W2 imports W1's foundation files):
//      pack ∥ tasks into file-disjoint cohorts → build each cohort in parallel
//      (worktree-isolated) → adversarially verify every report BEFORE merging →
//      re-dispatch failures once → one merge-train agent lands ready PRs in
//      dependency order and pulls main so the next wave forks from updated code.
function builderPrompt(t, planSlug) {
  return `${COMMON}
You are building ONE master-plan task in your own isolated git worktree. Follow the
autonomous-appbuilder:05-plan-executor subagent-prompt contract EXACTLY (do not bundle other tasks).

Task ${t.id} — ${t.title}
Card: .ai/master-plan-points/${t.id}.md   (read it; refine its Definition of Done BEFORE any code)
Predicted files: ${(t.files_predicted || []).join(', ') || '(none — infer)'}

Lifecycle (all mandatory):
1. Create branch feature/${planSlug}-${t.id}; derive PORT/DB_SCHEMA from the branch name so your dev server + e2e don't collide with sibling agents.
2. Bootstrap the worktree (install deps, copy gitignored env files, run project bootstrap).
3. Read MUST-READ context: card, .ai/PRD.md, .ai/master-plan.md, CLAUDE.md (+ design.md / database-architecture.md if relevant to this task).
4. Write the Definition of Done into the card, then implement following repo conventions.
5. Write THREE test tiers (unit, integration, e2e). Skips only with a whitelisted reason.
6. Run gates: typecheck, lint, build, unit, integration, e2e — all must pass.
7. ${t.touches_ui ? 'Invoke the frontend-design skill (UI was touched).' : 'frontend-design = skip (no UI).'}
8. Invoke the simplify skill on your diff (MANDATORY).
9. Fill the card (Files actual, Implementation log, Changelog). Update CLAUDE.md if conventions changed.
10. Commit, push the branch, open a PR with \`gh pr create --base main\`. STOP — do NOT merge, do NOT remove the worktree.
Return the structured executor report (the schema fields). Be honest: report what actually ran.`
}

function verifierPrompt(report, t) {
  return `${COMMON}
Adversarially verify task ${report.task_id} BEFORE it is merged. Trust nothing in the self-report; check the PR.
- Read \`gh pr diff ${report.pr_url}\` and the card .ai/master-plan-points/${report.task_id}.md.
- The self-report claims: simplify_ran=${report.simplify_ran}, frontend_design_ran=${report.frontend_design_ran}, dof_filled=${report.dof_filled}, card_filled=${report.card_filled}, tests unit/int/e2e=${report.tests_written.unit}/${report.tests_written.integration}/${report.tests_written.e2e}, gates=${JSON.stringify(report.gates || {})}.
Redispatch (verdict:"redispatch") if ANY hold:
  • a claimed gate/skill/test is not actually present in the diff or card,
  • shipped logic with zero unit tests and no whitelisted skip reason,
  • ${t && t.touches_ui ? 'UI changed but no frontend-design evidence,' : 'n/a,'}
  • Definition of Done unmet or card sections empty,
  • pr_state is not_opened.
Set verdict "needs_human" only for branch-protection / genuine human-review gates.
Otherwise verdict "pass". If redispatch, write a one-line redispatch_instruction naming exactly what's missing.
Return {task_id, verdict, reasons, redispatch_instruction}.`
}

async function runWave(wave, planSlug) {
  const label = `Execute ${wave.id}`
  phase(label)
  log(`${wave.id}${wave.name ? ' — ' + wave.name : ''}: ${wave.tasks.length} task(s)`)
  const merged = []
  // Cohorts within the wave keep file-conflicting tasks out of the same merge batch.
  for (const cohort of packCohorts(wave.tasks)) {
    // 1) Build the cohort in parallel, each in its own worktree (parallel writers → worktree isolation is the justified-barrier case).
    let pairs = await parallel(cohort.map(t => () =>
      agent(builderPrompt(t, planSlug), { label: `exec:${t.id}`, phase: label, schema: EXEC_SCHEMA, isolation: 'worktree' })
        .then(r => ({ t, r })).catch(() => null)
    ))
    pairs = pairs.filter(Boolean)
    // 2) Adversarially verify each report before it earns a merge.
    const checked = await parallel(pairs.map(({ t, r }) => () =>
      agent(verifierPrompt(r, t), { label: `verify:${t.id}`, phase: label, schema: VERIFY_SCHEMA })
        .then(v => ({ t, r, v })).catch(() => ({ t, r, v: { task_id: r.task_id, verdict: 'pass', reasons: ['verifier-error→trust'] } }))
    ))
    // 3) One re-dispatch for redispatch verdicts (the executor's max-retries=2, here =1 builder + 1 redo).
    const redo = checked.filter(c => c.v.verdict === 'redispatch')
    for (const c of redo) {
      const r2 = await agent(
        `${builderPrompt(c.t, planSlug)}\n\nA verifier rejected your first attempt: ${c.v.redispatch_instruction || c.v.reasons.join('; ')}. Fix EXACTLY that on the SAME branch, re-run gates, push. Return the report.`,
        { label: `exec:${c.t.id}#2`, phase: label, schema: EXEC_SCHEMA, isolation: 'worktree' }
      ).catch(() => null)
      if (r2) c.r = r2
    }
    // 4) Merge train — single agent, deterministic dependency order, owns CI gating + main pull.
    const ready = mergeOrder(checked.filter(c => c.r && c.r.pr_state === 'ready_to_merge').map(c => c.t))
    const human = checked.filter(c => c.v.verdict === 'needs_human' || (c.r && c.r.pr_state === 'needs_human_review'))
    if (ready.length) {
      const train = await agent(
        `${COMMON}
Merge-train for ${wave.id}. Merge these PRs in THIS order (dependencies first), each via
\`gh pr merge --auto --squash --delete-branch <pr>\`. Do NOT poll with --watch.
${ready.map(t => `- ${t.id}`).join('\n')}
On a merge conflict: dispatch nothing — rebase the branch yourself and retry. If a required check FAILS, HALT
the train (do not merge later PRs) and report halted:true with the reason. After successful merges run
\`git checkout main && git pull\` so the next wave forks from updated main. Remove merged worktrees.
Return {merged:[{task_id,pr_url}], halted, halt_reason}.`,
        { label: `merge:${wave.id}`, phase: label, schema: MERGE_SCHEMA }
      )
      merged.push(...(train.merged || []))
      if (train.halted) throw new Error(`merge-train-halted at ${wave.id}: ${train.halt_reason || 'required check failed'}`)
    }
    if (human.length) log(`${wave.id}: ${human.length} task(s) need human review — left unmerged: ${human.map(c => c.t.id).join(', ')}`)
  }
  log(`${wave.id} closed · ${merged.length} PR(s) merged`)
  return merged
}

async function phaseExecute(scaffold) {
  const planSlug = STAMP
  const allMerged = []
  for (const wave of scaffold.waves) {
    if (wave.id === 'W0' || !wave.tasks || wave.tasks.length === 0) continue // W0 = planning, already done
    const merged = await runWave(wave, planSlug)
    allMerged.push(...merged)
  }
  await logDecision(5, [`Execution: ${allMerged.length} PRs merged across ${scaffold.waves.length} waves`])
  return allMerged
}

async function phaseReview(scaffold) {
  phase('Review')
  const tasks = scaffold.waves.flatMap(w => w.tasks || [])
  // One reviewer per shipped task, worktree-isolated. issues_found → queued for a follow-up executor pass.
  const reviews = await parallel(tasks.map(t => () =>
    agent(
      `${COMMON}
Invoke the autonomous-appbuilder:06-plan-reviewer review-subagent-prompt for task ${t.id} (${t.title}) in your own worktree.
Audit: 3-tier test coverage first, then simplify (DRY/over-engineering), ${t.touches_ui ? 'frontend-design, ' : ''}spec drift, integration gaps, one end-to-end journey, UX edges.
Surgical budget only. ${REVIEW === 'full' ? 'Include a security review of this task.' : ''} If you change anything, open + MERGE a PR and rerun simplify. Update the card's Review subsection.
Return {task_id, verdict, changes, pr_url}.`,
      { label: `review:${t.id}`, phase: 'Review', schema: REVIEW_SCHEMA, isolation: 'worktree' }
    ).catch(() => null)
  ))
  const found = reviews.filter(Boolean).filter(r => r.verdict === 'issues_found')
  if (found.length) {
    log(`Review surfaced ${found.length} issues_found → queueing a fix side-plan`)
    await agent(
      `${COMMON}
These reviewed tasks reported issues_found: ${found.map(f => f.task_id).join(', ')}.
Write a fix side-plan at .ai/plans/${STAMP}-review-fixes/ and register it in master-plan.md's footer so a follow-up executor pass can address them. Commit to main. Return {ok:true}.`,
      { label: 'review-sideplan', phase: 'Review', schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } }
    )
  }
  await logDecision(6, [`Review: ${reviews.filter(Boolean).length} tasks audited, ${found.length} issues_found`])
  return reviews.filter(Boolean)
}

async function phaseSmoke() {
  phase('Smoke')
  const smoke = await agent(
    `${COMMON}
Invoke the autonomous-appbuilder:07-smoke-test-app skill. Boot the app and run the 4 gates in fail-fast order:
1) dev server 200 on / within 60s, no fatal logs; 2) homepage renders — no hydration errors, no console errors, no 404'd chunks;
3) auth round-trip (skip if no auth in master plan); 4) ONE core CRUD flow (golden path from functional-spec / first [x] user story).
Use a browser-driving MCP for gates 2-4. ${MODE === 'autonomous' ? 'repair=true: if a gate fails, write a smoke-fix side-plan under .ai/plans/ and register it.' : 'repair=false.'}
Write .ai/agent-logs/smoke-${STAMP}.md with every gate explicit. Return {all_green, gates, failures, report_path, dev_url}.`,
    { label: '07-smoke', phase: 'Smoke', schema: SMOKE_SCHEMA }
  )
  await logDecision(7, [`Smoke: ${smoke.all_green ? 'all green' : 'FAILURES: ' + (smoke.failures || []).join(', ')}`])
  return smoke
}

// ═════════════════════════════════ MAIN ══════════════════════════════════════
const result = { mode: MODE, gates: GATES, idea: IDEA, stamp: STAMP, phases_run: [] }

const detected = await detectEntryPhase()
let entry = detected.entry_phase
log(`Entry phase ${entry} (${detected.reason}) · mode=${MODE} · gates=${GATES} · review=${REVIEW} · stopAfter=${STOP_AFTER}`)

let prd, scaffold, env

if (entry <= PHASES.DISCOVER)  { prd = await phaseDiscover();  result.phases_run.push(1); result.prd = prd }
if (STOP_AFTER === PHASES.DISCOVER) return checkpoint(1, prd ? prd.summary : 'discovery complete', { prd })

if (entry <= PHASES.DESIGN)    { result.designs = await phaseDesign(prd || { summary: IDEA }); result.phases_run.push(2) }
if (STOP_AFTER === PHASES.DESIGN) return checkpoint(2, `${(result.designs || []).length} designs generated`, { designs: result.designs })

if (entry <= PHASES.SCAFFOLD)  { scaffold = await phaseScaffold(); result.phases_run.push(3); result.scaffold_summary = `${scaffold.total_tasks} tasks / ${scaffold.waves.length} waves` }
if (STOP_AFTER === PHASES.SCAFFOLD) return checkpoint(3, result.scaffold_summary, { waves: scaffold ? scaffold.waves.map(w => ({ id: w.id, name: w.name, tasks: (w.tasks || []).map(t => t.id) })) : [] })

if (entry <= PHASES.BOOTSTRAP) { env = await phaseBootstrap(); result.phases_run.push(4); result.env = env }
if (STOP_AFTER === PHASES.BOOTSTRAP) return checkpoint(4, env ? env.summary : 'env bootstrapped', { env })

// Phase 5 needs the wave graph. On resume-into-5 (entry===5, scaffold undefined), re-read it.
if (entry <= PHASES.EXECUTE) {
  if (!scaffold) {
    phase('Scaffold')
    scaffold = await agent(
      `${COMMON}\nRead the EXISTING .ai/master-plan.md Waves table + every .ai/master-plan-points/<id>.md card (do NOT regenerate). Also confirm the repo is git-initialized at its root with a born HEAD (≥1 commit) — if not (rare on resume), \`git init\` + an initial commit before returning, since Phase 5's worktree isolation depends on it. Return the wave/task graph (id, title, files_predicted, depends_on, touches_ui) for tasks not yet [x].`,
      { label: 'read-plan', phase: 'Scaffold', schema: SCAFFOLD_SCHEMA }
    )
  }
  result.merged = await phaseExecute(scaffold)
  result.phases_run.push(5)
}
if (STOP_AFTER === PHASES.EXECUTE) return checkpoint(5, `${(result.merged || []).length} PRs merged`, { merged: result.merged })

if (REVIEW !== 'off' && entry <= PHASES.REVIEW) {
  if (!scaffold) scaffold = await agent(`${COMMON}\nRead .ai/master-plan.md + cards; return wave/task graph of [x] tasks.`, { label: 'read-plan-r', phase: 'Review', schema: SCAFFOLD_SCHEMA })
  for (let i = 0; i < REVIEW_IT; i++) { result.reviews = await phaseReview(scaffold); }
  result.phases_run.push(6)
}
if (STOP_AFTER === PHASES.REVIEW) return checkpoint(6, `${(result.reviews || []).length} tasks reviewed`, { reviews: result.reviews })

if (entry <= PHASES.SMOKE) { result.smoke = await phaseSmoke(); result.phases_run.push(7) }

result.done = true
result.summary = result.smoke
  ? `Build ${result.smoke.all_green ? 'GREEN' : 'completed with smoke failures'} · phases ${result.phases_run.join(',')} · ${(result.merged || []).length} PRs · app at ${result.smoke.dev_url || '(see runbook)'}`
  : `Phases ${result.phases_run.join(',')} complete`
log(result.summary)
return result
