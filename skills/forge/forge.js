export const meta = {
  name: 'forge',
  description: 'Walk-away autonomous web-app builder: signed-off spec → continuous closed verification loop → beautiful, deployed, first-shot-verified app. Verification wraps every unit of work; nothing integrates until green.',
  whenToUse: 'Launched by the forge skill AFTER the pre-launch intake (SPEC.md + acceptance.feature + prototype sign-off). Runs detached for hours/days; resumable via resumeFromRunId.',
  phases: [
    { title: 'Detect',     detail: 'resume point from on-disk green state' },
    { title: 'Foundation', detail: 'design tournament + architecture + scaffold + tracer bullet' },
    { title: 'Build',      detail: 'continuous: cohort build → verify-slice → repair, incremental rolling oracle' },
    { title: 'Harden',     detail: 'full 7-layer oracle until clean streak; beauty loop; brake' },
    { title: 'Deploy',     detail: 'deploy + re-verify the full oracle against the live URL' },
    { title: 'Handoff',    detail: 'assemble evidence dossier + maintainability kit' },
  ],
}

// The Workflow runtime may hand `args` through as a JSON STRING rather than a
// parsed object — parse defensively so every arg below actually takes effect.
const A = (() => { try { return typeof args === 'string' ? JSON.parse(args) : (args || {}) } catch (e) { return {} } })()

// ── Resolved parameters (see docs/superpowers/plans/...forge...; all tunable) ─
const CLEAN_STREAK_N = A.cleanStreakN || 2
const CONVERGENCE_DELTA = A.convergenceDelta || 0.01
const CONVERGENCE_WINDOW = 2
const STALL_K = 2
const SCORE_WEIGHTS = { function: 0.35, desirability: 0.20, beauty: 0.20, a11y: 0.10, perf: 0.10, security: 0.05 }
const STAMP = A.runStamp || 'run'
const STOP_AFTER = A.stopAfter || null // resume/debug bound (NOT a walk-away gate); stop after this phase
const SPEC = A.specPath || '.ai/forge/SPEC.md'
const FEATURE = A.acceptancePath || '.ai/forge/acceptance.feature'
const STEERING = A.steeringPath || '.ai/forge/STEERING.md'
const DEPLOY = A.deploy || (A.creds ? 'prod' : 'local')
const DESIGN_N = A.designN || (budget && budget.total ? Math.min(8, Math.max(4, Math.floor(budget.total / 150000))) : 6)

// ── Shared prompt scaffolding ────────────────────────────────────────────────
const COMMON = `You are a fresh-context subagent inside the Forge build workflow (walk-away mode — the human is NOT watching; never ask questions).
Source of truth: ${SPEC} and ${FEATURE}. Honor ${STEERING} if it has content.
File-as-state: deliverables are files on disk + a schema-valid return (your final message IS data, not prose).
Scope sentinel: build ONLY what the spec/acceptance asks (YAGNI); flag scope creep AND scope loss.`

function p(role, body) { return `${COMMON}\n\n## Your role: ${role}\n${body}` }

// ── Pure helpers (unit-tested; no agent/IO) ──────────────────────────────────
function overlap(a = [], b = []) { return a.some((f) => b.includes(f)) }

function packCohorts(tasks) {
  const cohorts = []
  for (const t of tasks) {
    if (!t.files_predicted || t.files_predicted.length === 0) { cohorts.push([t]); continue }
    let placed = false
    for (const c of cohorts) {
      if (!c.some((o) => overlap(o.files_predicted, t.files_predicted))) { c.push(t); placed = true; break }
    }
    if (!placed) cohorts.push([t])
  }
  return cohorts
}

function mergeOrder(tasks) {
  return [...tasks].sort((x, y) => {
    if ((y.depends_on || []).includes(x.id)) return -1
    if ((x.depends_on || []).includes(y.id)) return 1
    return String(x.id).localeCompare(String(y.id), undefined, { numeric: true })
  })
}

function composite(scores) {
  let sum = 0
  for (const k of Object.keys(SCORE_WEIGHTS)) sum += (scores[k] || 0) * SCORE_WEIGHTS[k]
  return sum
}

// history = composite scores, newest last. Converged when the last WINDOW deltas are all < DELTA.
function convergenceReached(history, window = CONVERGENCE_WINDOW, delta = CONVERGENCE_DELTA) {
  if (history.length < window + 1) return false
  const recent = history.slice(-(window + 1))
  for (let i = 1; i < recent.length; i++) if (recent[i] - recent[i - 1] >= delta) return false
  return true
}

// Given files a change touched + the green-lock flow catalog, return impacted flows.
function selectImpactedFlows(changedFiles = [], flows = []) {
  return flows.filter((flow) => (flow.touches || []).some((t) => changedFiles.includes(t)))
}

// ── Agent return schemas ──────────────────────────────────────────────────────
const SCHEMAS = {
  DETECT: { type: 'object', properties: { entry_phase: { type: 'string', enum: ['foundation', 'build', 'harden', 'deploy', 'handoff', 'done'] }, reason: { type: 'string' } }, required: ['entry_phase', 'reason'] },
  DESIGN: { type: 'object', properties: { file: { type: 'string' }, concept: { type: 'string' } }, required: ['file', 'concept'] },
  PICK: { type: 'object', properties: { winner: { type: 'string' }, rationale: { type: 'string' }, tokens_path: { type: 'string' } }, required: ['winner', 'rationale'] },
  FOUNDATION: {
    type: 'object',
    properties: {
      boots_green: { type: 'boolean' }, preview_url: { type: 'string' }, tracer_green: { type: 'boolean' }, arch_novel: { type: 'boolean' },
      units: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, files_predicted: { type: 'array', items: { type: 'string' } }, depends_on: { type: 'array', items: { type: 'string' } }, touches_ui: { type: 'boolean' } }, required: ['id', 'title', 'files_predicted'] } },
    },
    required: ['boots_green', 'tracer_green', 'units'],
  },
  BUILD: { type: 'object', properties: { unit_id: { type: 'string' }, status: { type: 'string', enum: ['green', 'stalled', 'blocked'] }, branch: { type: 'string' }, files_changed: { type: 'array', items: { type: 'string' } }, flows_added: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, touches: { type: 'array', items: { type: 'string' } } }, required: ['id'] } }, repair_attempts: { type: 'number' }, summary: { type: 'string' } }, required: ['unit_id', 'status', 'files_changed', 'summary'] },
  MERGE: { type: 'object', properties: { merged: { type: 'array', items: { type: 'object', properties: { unit_id: { type: 'string' } }, required: ['unit_id'] } }, halted: { type: 'boolean' }, halt_reason: { type: 'string' } }, required: ['merged', 'halted'] },
  ORACLE: { type: 'object', properties: { all_green: { type: 'boolean' }, scores: { type: 'object', properties: { function: { type: 'number' }, desirability: { type: 'number' }, beauty: { type: 'number' }, a11y: { type: 'number' }, perf: { type: 'number' }, security: { type: 'number' } }, required: ['function', 'desirability', 'beauty', 'a11y', 'perf', 'security'] }, failures: { type: 'array', items: { type: 'string' } }, requirement_coverage: { type: 'object', properties: { covered: { type: 'number' }, total: { type: 'number' }, gaps: { type: 'array', items: { type: 'string' } } }, required: ['covered', 'total'] } }, required: ['all_green', 'scores'] },
  REPAIR: { type: 'object', properties: { fixed: { type: 'boolean' }, addressed: { type: 'array', items: { type: 'string' } }, files_changed: { type: 'array', items: { type: 'string' } } }, required: ['fixed', 'files_changed'] },
  DEPLOY: { type: 'object', properties: { url: { type: 'string' }, prod_oracle_green: { type: 'boolean' }, failures: { type: 'array', items: { type: 'string' } } }, required: ['prod_oracle_green'] },
  HANDOFF: { type: 'object', properties: { report_path: { type: 'string' }, url: { type: 'string' }, evidence_complete: { type: 'boolean' } }, required: ['report_path', 'evidence_complete'] },
}

// ── Test hook: expose pure internals, then bail before orchestrating. ─────────
if (A.__exportInternals) {
  return { packCohorts, mergeOrder, composite, convergenceReached, selectImpactedFlows, schemas: SCHEMAS }
}

// ══════════════════════════════ PHASE FUNCTIONS ══════════════════════════════
const PHASE_ORDER = ['foundation', 'build', 'harden', 'deploy', 'handoff']
function atOrAfter(entry, target) { return PHASE_ORDER.indexOf(target) >= PHASE_ORDER.indexOf(entry) }

async function detect() {
  phase('Detect')
  if (A.startFrom) return { entry_phase: A.startFrom, reason: 'override' }
  return agent(
    p('resume detector', `Read on-disk Forge state (plan checkboxes, green-lock transcript index, last deployed marker) WITHOUT modifying anything. Decide the earliest phase that still has work: foundation | build | harden | deploy | handoff | done. Return {entry_phase, reason}.`),
    { label: 'detect', phase: 'Detect', schema: SCHEMAS.DETECT }
  )
}

async function foundation() {
  phase('Foundation')
  // Design tournament (breadth). parallel() barrier: the judge needs all candidates.
  const designs = (await parallel(Array.from({ length: DESIGN_N }, (_, i) => () =>
    agent(
      p(`design exploration ${i + 1}/${DESIGN_N}`, `Produce ONE self-contained HTML exploration of the product's primary page from ${SPEC}. Distinct direction from siblings. Native dark/light, no generic emoji. Write docs/forge/${STAMP}/design-${i + 1}.html with a concept comment on line 1. Return {file, concept}.`),
      { label: `design-${i + 1}`, phase: 'Foundation', schema: SCHEMAS.DESIGN }
    )
  ))).filter(Boolean)
  const pick = await agent(
    p('design judge panel', `Score these ${designs.length} explorations against the brief in ${SPEC} + any reference cues, using distinct lenses (hierarchy, typography, restraint, fit-to-audience). Pick the winner, distill its tokens to .ai/forge/design.md, and return {winner, rationale, tokens_path}.\n${designs.map((d) => `- ${d.file}: ${d.concept}`).join('\n')}`),
    { label: 'design-pick', phase: 'Foundation', schema: SCHEMAS.PICK }
  )
  // Architecture + scaffold + tracer bullet (one agent — sequential spine work).
  const f = await agent(
    p('foundation builder', `Pick the stack/architecture for ${SPEC} (use a known-good web recipe unless the spec is genuinely novel — set arch_novel accordingly). Scaffold the repo, get dev booting green, deploy a hello-world to get a rolling preview URL. GIT IS A HARD PRECONDITION for the Build phase: ensure the repo is git-initialized at its ROOT with a green \`main\` and at least one commit (run \`git init\` + an initial commit if needed; if a framework CLI like create-next-app would init git inside a subdir, init the monorepo root FIRST so the git root is the repo root) — the Build phase builds each unit in an isolated \`git worktree\`, which can't be created from an unborn HEAD. Then build the TRACER BULLET: the single north-star flow end-to-end (auth+data+UI+deploy) and push it through the full oracle. Decompose the REMAINING work into units (id, title, files_predicted, depends_on, touches_ui). Use design tokens from ${pick.tokens_path || '.ai/forge/design.md'}. Return the FOUNDATION schema.`),
    { label: 'foundation', phase: 'Foundation', schema: SCHEMAS.FOUNDATION }
  )
  if (f.preview_url) log(`▸ tracer live: ${f.preview_url}`)
  return f
}

function builderPrompt(u) {
  return p(`unit builder: ${u.id} — ${u.title}`, `Build ONLY unit ${u.id} in your own worktree on branch feature/forge-${u.id} (off main). Follow TDD; write tests adversarially from ${FEATURE} (intent, not your code). Predicted files: ${(u.files_predicted || []).join(', ') || '(infer)'}. Derive PORT/DB_SCHEMA from the branch name. Run the unit's oracle slice (build/types/lint/unit/integration/e2e + browser-drive its flow).${u.touches_ui ? ' Run a frontend-design pass.' : ''} Record each flow it adds as a green-lock transcript (id + the routes/modules it touches). When green, PUSH your branch — do NOT merge to main yourself (the orchestrator's merge train lands branches serially to avoid races). Return BUILD schema (status green|stalled|blocked, branch, files_changed, flows_added).`)
}

async function buildPhase(units, greenFlows) {
  phase('Build')
  for (const cohort of packCohorts(units)) {
    const results = (await parallel(cohort.map((u) => () =>
      agent(builderPrompt(u), { label: `build:${u.id}`, phase: 'Build', schema: SCHEMAS.BUILD, isolation: 'worktree' })
    ))).filter(Boolean)
    // Adaptive branch on stall (one alternative-approach round).
    for (const r of results.filter((x) => x.status === 'stalled')) {
      const u = cohort.find((c) => c.id === r.unit_id)
      const alt = await agent(
        `${builderPrompt(u)}\n\nThe straightforward approach stalled after ${STALL_K} repairs. Take a DIFFERENT approach (different lib/pattern/decomposition). Return BUILD schema.`,
        { label: `build:${u.id}#alt`, phase: 'Build', schema: SCHEMAS.BUILD, isolation: 'worktree' }
      )
      if (alt) Object.assign(r, alt)
    }
    // Serial merge train: land green branches in dependency order so cohort-mates
    // never race on main (builders push but do NOT self-merge).
    const greenTasks = mergeOrder(cohort.filter((c) => results.find((r) => r.unit_id === c.id && r.status === 'green')))
    if (greenTasks.length) {
      const train = await agent(
        p('merge train', `Land these green unit branches into main ONE AT A TIME, in this exact order (dependencies first) — never concurrently:\n${greenTasks.map((t) => `- ${t.id}: feature/forge-${t.id}`).join('\n')}\nFor each: fast-forward/squash-merge to main; if it conflicts, rebase that branch and retry; after each merge confirm main still boots. If a merge can't land (failing check), HALT (do not land later branches) and report halted:true with the reason. Then \`git checkout main && git pull\` so the next cohort forks from updated main. Delete merged branches. Return MERGE schema.`),
        { label: `merge:${cohort.map((c) => c.id).join('-')}`, phase: 'Build', schema: SCHEMAS.MERGE }
      )
      if (train && train.halted) throw new Error(`merge-train halted in build cohort: ${train.halt_reason || 'check failed'}`)
    }
    // Incremental rolling oracle on impacted flows + a cheap whole-app smoke (runs on integrated main).
    const changed = results.flatMap((r) => r.files_changed || [])
    for (const r of results) greenFlows.push(...(r.flows_added || []))
    const impacted = selectImpactedFlows(changed, greenFlows)
    await agent(
      p('incremental rolling oracle', `Re-drive ONLY the previously-green flows this cohort's changes (${changed.join(', ') || '(none)'}) can affect, plus a cheap whole-app smoke: ${impacted.map((f) => f.id).join(', ') || '(none → smoke only)'}. Replay their green-lock transcripts in a real browser. Repair any regression before returning. Return ORACLE schema.`),
      { label: `rolling:${cohort.map((c) => c.id).join('-')}`, phase: 'Build', schema: SCHEMAS.ORACLE }
    )
  }
}

async function fullOracle(label, phaseName) {
  return agent(
    p('full oracle', `Run the COMPLETE 7-layer oracle against the whole app: static (types/lint/audit/secret-scan), tests (mutation-checked on core modules, determinism harness, requirement-coverage vs ${FEATURE}), runtime (boots clean, real browser drives EVERY user story + adversarial break-it QA), quality (aesthetic vs .ai/forge/design.md + a11y WCAG + perf budget), security (red-team the running app: auth bypass/injection/IDOR/secret-exfil), desirability (fresh-eyes acceptance reading only ${SPEC}+${FEATURE}, walking the app as 2-3 personas vs the north-star). Replay ALL green-lock transcripts. Return ORACLE schema with per-category scores.`),
    { label, phase: phaseName, schema: SCHEMAS.ORACLE }
  )
}

async function harden() {
  phase('Harden')
  // Loop the full oracle until CLEAN_STREAK_N consecutive greens; repair resets the streak.
  let streak = 0
  while (streak < CLEAN_STREAK_N) {
    const o = await fullOracle('oracle', 'Harden')
    if (o.all_green) { streak++; continue }
    streak = 0
    await agent(
      p('repairer', `The oracle reported failures: ${(o.failures || []).join('; ') || '(see scorecard)'}. Fix the SMALLEST root cause for each (code or test), re-run the affected slice, integrate. Return REPAIR schema.`),
      { label: 'repair', phase: 'Harden', schema: SCHEMAS.REPAIR }
    )
  }
  // Beauty loop, governed by the brake (convergence OR ceiling).
  const history = []
  while (true) {
    const b = await agent(
      p('beauty refiner', `Screenshot every screen; a diverse aesthetic panel scores vs .ai/forge/design.md + references + named heuristics (micro-interactions, empty/loading/error states, responsive, dark mode, motion). Apply targeted refinements, then RE-RUN the visual AND functional oracle (polish must not break behavior). Return ORACLE schema.`),
      { label: 'beauty', phase: 'Harden', schema: SCHEMAS.ORACLE }
    )
    history.push(composite(b.scores))
    if (convergenceReached(history)) { log(`brake: beauty converged at ${history[history.length - 1].toFixed(3)}`); break }
    if (budget && budget.total && budget.remaining() < 50000) { log('brake: ceiling reached'); break }
  }
}

async function deployPhase() {
  phase('Deploy')
  const prodSteps = `Deploy to the real host using the provided creds. Wire source-control-backed CI deploy FIRST so the host builds from git (not a one-off upload):
1. Ensure a PRIVATE GitHub repo exists for this project and main is pushed. If there's no remote and \`gh auth status\` is authenticated: \`gh repo create <name> --private --source=. --push\`. If it already exists, just \`git push\`.
2. Link + connect Vercel so every push auto-deploys (prod on main, preview on branches): \`vercel link\` then \`vercel git connect\`. Set required env vars with \`vercel env add\` (NEVER invent secrets — surface any missing as a failure).
3. Trigger/confirm the production deploy (\`vercel --prod\`, or let the git push deploy) and capture the live URL.
If \`gh\` or \`vercel\` auth is absent, degrade gracefully: do a direct \`vercel --prod\` if possible, else fall back to local, and record the unconnected gap in failures (do NOT block the run).`
  return agent(
    p('deployer + prod verifier', `${DEPLOY === 'prod' ? prodSteps : 'No creds → skip remote deploy; record a screencast walkthrough of every verified flow instead.'} Then RE-RUN the full 7-layer oracle against the ${DEPLOY === 'prod' ? 'deployed URL' : 'local production build'} to catch SSR/edge/env-only breakage. Return DEPLOY schema (url = the live deployed URL).`),
    { label: 'deploy', phase: 'Deploy', schema: SCHEMAS.DEPLOY }
  )
}

async function handoff(dep) {
  phase('Handoff')
  return agent(
    p('handoff assembler', `Assemble the delivery package at .ai/forge/DELIVERY.md: per-requirement evidence (a clip/screenshot of the agent driving each ${FEATURE} scenario), the composite scorecard, an EVIDENCE dossier (per-flow evidence strength — NOT a confidence %), decisions + the alternatives considered & why rejected, known limitations, honest effort/cost vs the ceiling, lessons learned, a ~60s screencast, and a maintainability kit (architecture map + where-to-edit-what + ${SPEC} + plan). Confirm the delivered app ships error tracking + structured logging + a health endpoint. Live URL: ${dep.url || '(local)'}. Return HANDOFF schema.`),
    { label: 'handoff', phase: 'Handoff', schema: SCHEMAS.HANDOFF }
  )
}

// ══════════════════════════════════ MAIN ═════════════════════════════════════
const det = await detect()
const entry = det.entry_phase
log(`Forge entry: ${entry} (${det.reason}) · deploy=${DEPLOY} · designN=${DESIGN_N}`)
const result = { entry, stamp: STAMP, phases_run: [] }

if (entry === 'done') { result.done = true; result.note = 'already green'; return result }

function stop(after) { return STOP_AFTER === after }

let foundationResult
if (atOrAfter(entry, 'foundation')) { foundationResult = await foundation(); result.phases_run.push('foundation') }
if (stop('foundation')) { result.done = true; return result }

const greenFlows = []
if (atOrAfter(entry, 'build')) {
  if (!foundationResult) {
    foundationResult = await agent(
      p('plan reader', `Read the existing Forge plan + green-lock index (do NOT regenerate); return the FOUNDATION schema for units not yet green. First confirm the repo is git-initialized at its root with a born HEAD (≥1 commit) — if not (rare on resume), \`git init\` + an initial commit before returning, since the Build phase's worktree isolation depends on it.`),
      { label: 'foundation', phase: 'Foundation', schema: SCHEMAS.FOUNDATION }
    )
  }
  await buildPhase(foundationResult.units || [], greenFlows)
  result.phases_run.push('build')
}
if (stop('build')) { result.done = true; return result }

if (atOrAfter(entry, 'harden')) { await harden(); result.phases_run.push('harden') }
if (stop('harden')) { result.done = true; return result }

let dep
if (atOrAfter(entry, 'deploy')) { dep = await deployPhase(); result.phases_run.push('deploy') }
if (stop('deploy')) { result.done = true; return result }

let hand
if (atOrAfter(entry, 'handoff')) { hand = await handoff(dep || {}); result.phases_run.push('handoff') }

result.done = true
result.url = (dep && dep.url) || (hand && hand.url)
result.report = hand && hand.report_path
result.summary = `Forge complete · phases ${result.phases_run.join(',')} · app at ${result.url || '(local — see .ai/forge/DELIVERY.md)'}`
log(result.summary)
return result
