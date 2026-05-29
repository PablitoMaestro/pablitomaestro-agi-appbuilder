# Forge App-Builder Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `Forge` — a plugin-bundled Workflow that takes a signed-off spec and autonomously produces a verified, beautiful, deployed web app (walk-away UX, continuous closed verification loop).

**Architecture:** A single self-contained Workflow script (`skills/forge/forge.js`) orchestrates fresh-context agents through five phases over a continuous closed loop; a companion skill (`skills/forge/SKILL.md`) runs the pre-launch intake (a workflow can't prompt mid-run) and launches it. Pure orchestration logic (cohort packing, convergence/brake, test-impact selection) lives as testable functions inside the script, exposed for unit tests via an `__exportInternals` arg hook. A mock-agent harness validates the dispatch sequence without spawning real agents.

**Tech Stack:** JavaScript (ESM, runs in the Workflow sandbox — no `import`/Node APIs at runtime), the Claude Code `Workflow` tool (`agent`/`parallel`/`pipeline`/`phase`/`log`/`budget`/`args` globals), Node 22 + `node:test` + `node:assert` for the dev-time test harness only, packaged as a Claude Code plugin skill.

**Reference spec:** `docs/superpowers/specs/2026-05-29-forge-app-builder-design.md` (read it before starting).

---

## Resolved parameters (were §8 open questions)

These are pinned here so the plan has no placeholders. All live as named constants at the top of `forge.js` so they're trivially tunable.

| Param | Value | Rationale |
|---|---|---|
| `CLEAN_STREAK_N` | `2` | Full oracle must pass green twice consecutively to certify. Higher catches flakiness but costs; 2 is the sweet spot given the determinism harness already suppresses flakes. |
| `CONVERGENCE_DELTA` | `0.01` | Brake stops the beauty/hardening loop when the composite score improves < 1% across 2 iterations (or the ceiling is hit). |
| `CONVERGENCE_WINDOW` | `2` | Iterations of sub-`DELTA` improvement before stopping. |
| `DESIGN_N` | `budget ? clamp(4..8) : 6` | Design-tournament candidates; budget-scaled. |
| `ARCH_CANDIDATES` | `1` default, `3` only when the foundation agent flags the architecture as novel/risky | Most web stacks are determined; breadth only where it pays. |
| `SCORE_WEIGHTS` | function `0.35` · desirability `0.20` · beauty `0.20` · a11y `0.10` · perf `0.10` · security `0.05` | Composite quality score; sums to 1.0. Function dominates ("it works" first). |
| `STALL_K` | `2` | A unit's repair loop branches to alternatives after 2 failed repair attempts. |
| `IMPACT_GRANULARITY` | per-route + per-shared-module | Test-impact analysis unit for the incremental rolling oracle. |
| notification | launcher-side | The workflow `return`s `{done:true,...}`; the launching session (skill) sends the completion ping + live URL. The detached run itself only `log()`s. |

---

## File structure

| File | Responsibility |
|---|---|
| `skills/forge/forge.js` | The Workflow. Canonical, self-contained. meta + args + constants + schemas + pure helpers + phase functions + main sequence. |
| `skills/forge/SKILL.md` | Intake wrapper: bootstrap-copy the script into `.claude/workflows/`, tool preflight, react-don't-author interview, produce SPEC.md + acceptance.feature + prototype + ceiling, sign-off → launch. Claude-Code-only caveat. |
| `skills/forge/references/architecture.md` | Condensed architecture + args reference + pointer to the full spec. |
| `skills/forge/test/harness.mjs` | Dev-time test harness: loads `forge.js`, wraps the body in an async fn, injects mock globals, and either exports internals (for unit tests) or runs the orchestration recording every dispatch. |
| `skills/forge/test/forge.test.mjs` | `node:test` suite: unit tests for pure helpers + one orchestration-sequence integration test. |
| `.claude/workflows/forge.js` | Relative symlink → `skills/forge/forge.js` (local dogfooding; installed users get a copy via the skill bootstrap). |
| `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json` | Version bump → `0.3.0`, description mentions Forge. |
| `CHANGELOG.md`, `README.md`, `skills/README.md` | Document the new skill. |

**Self-contained-script rule:** `forge.js` may NOT `import`/`require` anything at runtime. All helpers are defined inline. The test harness reaches them via the `__exportInternals` arg hook (Task 2).

---

## Task 1: Test harness that can load and mock the workflow

**Files:**
- Create: `skills/forge/test/harness.mjs`

- [ ] **Step 1: Write the harness**

```javascript
// skills/forge/test/harness.mjs
// Loads forge.js, wraps its body the way the Workflow runtime does (async fn,
// top-level await + return legal), and injects mock globals so we can exercise
// orchestration logic without spawning real agents.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const FORGE = join(here, '..', 'forge.js')

export function loadForge() {
  let src = readFileSync(FORGE, 'utf8').replace(/^export const meta/m, 'const meta')
  return `async function __forge(){\n${src}\n}\n__forge`
}

// Run the workflow body with mock globals. `mockAgent(promptInfo)` returns the
// canned structured object for a given dispatch. Records every dispatch.
export async function runForge({ args = {}, mockAgent } = {}) {
  const dispatches = []
  const logs = []
  const phases = []
  const agent = async (prompt, opts = {}) => {
    const rec = { prompt, opts, label: opts.label, phase: opts.phase, schema: opts.schema, isolation: opts.isolation }
    dispatches.push(rec)
    return mockAgent ? mockAgent(rec, dispatches.length - 1) : null
  }
  const parallel = (thunks) => Promise.all(thunks.map((t) => t().catch(() => null)))
  const pipeline = async (items, ...stages) => {
    const out = []
    for (let i = 0; i < items.length; i++) {
      let v = items[i]
      try { for (const s of stages) v = await s(v, items[i], i) } catch { v = null }
      out.push(v)
    }
    return out
  }
  const phase = (t) => { phases.push(t) }
  const log = (m) => { logs.push(m) }
  const budget = { total: null, spent: () => 0, remaining: () => Infinity }

  const ctx = vm.createContext({ agent, parallel, pipeline, phase, log, budget, args, console, JSON, Math, Array, Object, String, Number, Boolean, Promise })
  const factory = vm.runInContext(loadForge(), ctx, { filename: 'forge.js' })
  const result = await factory()
  return { result, dispatches, logs, phases }
}

// Convenience: grab the pure internals (Task 2 exposes them on __exportInternals).
export async function internals() {
  const { result } = await runForge({ args: { __exportInternals: true } })
  return result
}
```

- [ ] **Step 2: Commit**

```bash
git add skills/forge/test/harness.mjs
git commit -m "test(forge): mock-agent harness for workflow orchestration"
```

---

## Task 2: forge.js skeleton — meta, args, constants, internals hook

**Files:**
- Create: `skills/forge/forge.js`
- Test: `skills/forge/test/forge.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// skills/forge/test/forge.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { internals, runForge } from './harness.mjs'

test('exposes pure internals via __exportInternals', async () => {
  const i = await internals()
  assert.equal(typeof i.packCohorts, 'function')
  assert.equal(typeof i.mergeOrder, 'function')
  assert.equal(typeof i.convergenceReached, 'function')
  assert.equal(typeof i.selectImpactedFlows, 'function')
  assert.equal(typeof i.composite, 'function')
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test skills/forge/test/`
Expected: FAIL (forge.js does not exist / no internals).

- [ ] **Step 3: Write the skeleton**

```javascript
// skills/forge/forge.js
export const meta = {
  name: 'forge',
  description: 'Walk-away autonomous web-app builder: signed-off spec → continuous closed verification loop → beautiful, deployed, first-shot-verified app. Reuses no leaf skills; verification wraps every unit of work.',
  whenToUse: 'Launched by the forge skill AFTER the pre-launch intake (SPEC.md + acceptance.feature + prototype sign-off). Runs detached for hours/days; resumable via resumeFromRunId.',
  phases: [
    { title: 'Detect', detail: 'resume point from on-disk green state' },
    { title: 'Foundation', detail: 'design tournament + architecture + scaffold + tracer bullet' },
    { title: 'Build', detail: 'continuous: cohort build → verify-slice → repair, incremental rolling oracle' },
    { title: 'Harden', detail: 'full 7-layer oracle until clean streak; beauty loop; brake' },
    { title: 'Deploy', detail: 'deploy + re-verify the full oracle against the live URL' },
    { title: 'Handoff', detail: 'assemble evidence dossier + maintainability kit' },
  ],
}

const A = args || {}

// ── Resolved parameters (see plan §"Resolved parameters") ────────────────────
const CLEAN_STREAK_N = A.cleanStreakN || 2
const CONVERGENCE_DELTA = A.convergenceDelta || 0.01
const CONVERGENCE_WINDOW = 2
const STALL_K = 2
const SCORE_WEIGHTS = { function: 0.35, desirability: 0.20, beauty: 0.20, a11y: 0.10, perf: 0.10, security: 0.05 }
const STAMP = A.runStamp || 'run'
const SPEC = A.specPath || '.ai/forge/SPEC.md'
const FEATURE = A.acceptancePath || '.ai/forge/acceptance.feature'
const STEERING = A.steeringPath || '.ai/forge/STEERING.md'
const DEPLOY = A.deploy || (A.creds ? 'prod' : 'local')
const DESIGN_N = A.designN || (budget && budget.total ? Math.min(8, Math.max(4, Math.floor(budget.total / 150_000))) : 6)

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
  for (const k of Object.keys(SCORE_WEIGHTS)) sum += (scores[k] ?? 0) * SCORE_WEIGHTS[k]
  return sum
}

// history = array of composite scores, newest last. Converged when the last
// CONVERGENCE_WINDOW deltas are all < CONVERGENCE_DELTA.
function convergenceReached(history, window = CONVERGENCE_WINDOW, delta = CONVERGENCE_DELTA) {
  if (history.length < window + 1) return false
  const recent = history.slice(-(window + 1))
  for (let i = 1; i < recent.length; i++) if (recent[i] - recent[i - 1] >= delta) return false
  return true
}

// Given files a change touched and the catalog of green-lock flows (each with
// the routes/modules it exercises), return the flows that must be re-driven.
function selectImpactedFlows(changedFiles = [], flows = []) {
  return flows.filter((flow) => (flow.touches || []).some((t) => changedFiles.includes(t)))
}

// Test hook: expose pure functions for unit testing, then bail before orchestrating.
if (A.__exportInternals) {
  return { packCohorts, mergeOrder, composite, convergenceReached, selectImpactedFlows }
}

return { done: false, note: 'skeleton — orchestration added in later tasks' }
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test skills/forge/test/`
Expected: PASS.

- [ ] **Step 5: Syntax-check as a workflow body**

Run:
```bash
node -e 'const fs=require("fs"),vm=require("vm");let s=fs.readFileSync("skills/forge/forge.js","utf8").replace(/export const meta/,"const meta");new vm.Script("async function __f(){\n"+s+"\n}");console.log("ok")'
```
Expected: `ok`.

- [ ] **Step 6: Commit**

```bash
git add skills/forge/forge.js skills/forge/test/forge.test.mjs
git commit -m "feat(forge): skeleton — meta, params, pure helpers, internals hook"
```

---

## Task 3: Unit-test and finalize the pure helpers

**Files:**
- Modify: `skills/forge/test/forge.test.mjs`

- [ ] **Step 1: Write the failing tests**

```javascript
test('packCohorts keeps file-disjoint tasks together, separates overlaps', async () => {
  const { packCohorts } = await internals()
  const tasks = [
    { id: '1', files_predicted: ['a.ts'] },
    { id: '2', files_predicted: ['b.ts'] },
    { id: '3', files_predicted: ['a.ts'] }, // overlaps 1
    { id: '4', files_predicted: [] },        // empty → own cohort
  ]
  const c = packCohorts(tasks)
  assert.deepEqual(c[0].map((t) => t.id), ['1', '2'])
  assert.deepEqual(c[1].map((t) => t.id), ['3'])
  assert.deepEqual(c[2].map((t) => t.id), ['4'])
})

test('mergeOrder puts dependencies before dependents', async () => {
  const { mergeOrder } = await internals()
  const o = mergeOrder([{ id: '2', depends_on: ['1'] }, { id: '1', depends_on: [] }])
  assert.deepEqual(o.map((t) => t.id), ['1', '2'])
})

test('composite applies weights and sums to the score', async () => {
  const { composite } = await internals()
  const s = composite({ function: 1, desirability: 1, beauty: 1, a11y: 1, perf: 1, security: 1 })
  assert.ok(Math.abs(s - 1.0) < 1e-9)
})

test('convergenceReached true only after a flat window', async () => {
  const { convergenceReached } = await internals()
  assert.equal(convergenceReached([0.5, 0.8, 0.9]), false)        // still improving
  assert.equal(convergenceReached([0.90, 0.905, 0.908]), true)    // < 1% twice
})

test('selectImpactedFlows returns only flows touching changed files', async () => {
  const { selectImpactedFlows } = await internals()
  const flows = [{ id: 'checkout', touches: ['cart.ts'] }, { id: 'login', touches: ['auth.ts'] }]
  assert.deepEqual(selectImpactedFlows(['cart.ts'], flows).map((f) => f.id), ['checkout'])
})
```

- [ ] **Step 2: Run; fix helpers until green**

Run: `node --test skills/forge/test/`
Expected: PASS (helpers from Task 2 should already satisfy these; fix any mismatch in `forge.js`).

- [ ] **Step 3: Commit**

```bash
git add skills/forge/test/forge.test.mjs skills/forge/forge.js
git commit -m "test(forge): unit tests for cohort/merge/composite/convergence/impact"
```

---

## Task 4: Schemas + shared prompt template

**Files:**
- Modify: `skills/forge/forge.js`
- Modify: `skills/forge/test/forge.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
test('all schemas are well-formed objects with type+properties', async () => {
  const { schemas } = await internals()
  for (const [name, s] of Object.entries(schemas)) {
    assert.equal(s.type, 'object', `${name}.type`)
    assert.ok(s.properties && Object.keys(s.properties).length, `${name}.properties`)
    assert.ok(Array.isArray(s.required), `${name}.required`)
  }
  // spot-check the oracle scorecard shape
  assert.ok(schemas.ORACLE.properties.scores)
  assert.ok(schemas.ORACLE.properties.all_green)
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test skills/forge/test/`
Expected: FAIL (`schemas` undefined on internals).

- [ ] **Step 3: Add schemas + the prompt helper + export them**

Add to `forge.js` (before the `__exportInternals` hook). Define a `COMMON` preamble and a `p()` template, then the schemas object:

```javascript
const COMMON = `You are a fresh-context subagent inside the Forge build workflow (walk-away mode — the human is not watching; never ask questions).
Source of truth: ${SPEC} and ${FEATURE}. Honor ${STEERING} if present.
File-as-state: deliverables are files on disk + a schema-valid return (your final message IS data, not prose).
Discipline: scope sentinel — build ONLY what the spec/acceptance asks (YAGNI); flag scope creep and scope loss.`

function p(role, body) { return `${COMMON}\n\n## Your role: ${role}\n${body}` }

const SCHEMAS = {
  DETECT: { type: 'object', properties: { entry_phase: { type: 'string', enum: ['foundation', 'build', 'harden', 'deploy', 'handoff', 'done'] }, reason: { type: 'string' } }, required: ['entry_phase', 'reason'] },
  DESIGN: { type: 'object', properties: { file: { type: 'string' }, concept: { type: 'string' } }, required: ['file', 'concept'] },
  PICK: { type: 'object', properties: { winner: { type: 'string' }, rationale: { type: 'string' }, tokens_path: { type: 'string' } }, required: ['winner', 'rationale'] },
  FOUNDATION: { type: 'object', properties: { boots_green: { type: 'boolean' }, preview_url: { type: 'string' }, tracer_green: { type: 'boolean' }, arch_novel: { type: 'boolean' }, units: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, files_predicted: { type: 'array', items: { type: 'string' } }, depends_on: { type: 'array', items: { type: 'string' } }, touches_ui: { type: 'boolean' } }, required: ['id', 'title', 'files_predicted'] } } }, required: ['boots_green', 'tracer_green', 'units'] },
  BUILD: { type: 'object', properties: { unit_id: { type: 'string' }, status: { type: 'string', enum: ['green', 'stalled', 'blocked'] }, files_changed: { type: 'array', items: { type: 'string' } }, flows_added: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, touches: { type: 'array', items: { type: 'string' } } }, required: ['id'] } }, repair_attempts: { type: 'number' }, summary: { type: 'string' } }, required: ['unit_id', 'status', 'files_changed', 'summary'] },
  ORACLE: { type: 'object', properties: { all_green: { type: 'boolean' }, scores: { type: 'object', properties: { function: { type: 'number' }, desirability: { type: 'number' }, beauty: { type: 'number' }, a11y: { type: 'number' }, perf: { type: 'number' }, security: { type: 'number' } }, required: ['function', 'desirability', 'beauty', 'a11y', 'perf', 'security'] }, failures: { type: 'array', items: { type: 'string' } }, requirement_coverage: { type: 'object', properties: { covered: { type: 'number' }, total: { type: 'number' }, gaps: { type: 'array', items: { type: 'string' } } }, required: ['covered', 'total'] } }, required: ['all_green', 'scores'] },
  REPAIR: { type: 'object', properties: { fixed: { type: 'boolean' }, addressed: { type: 'array', items: { type: 'string' } }, files_changed: { type: 'array', items: { type: 'string' } } }, required: ['fixed', 'files_changed'] },
  DEPLOY: { type: 'object', properties: { url: { type: 'string' }, prod_oracle_green: { type: 'boolean' }, failures: { type: 'array', items: { type: 'string' } } }, required: ['prod_oracle_green'] },
  HANDOFF: { type: 'object', properties: { report_path: { type: 'string' }, url: { type: 'string' }, evidence_complete: { type: 'boolean' } }, required: ['report_path', 'evidence_complete'] },
}
```

Update the internals hook to also return `schemas`:

```javascript
if (A.__exportInternals) {
  return { packCohorts, mergeOrder, composite, convergenceReached, selectImpactedFlows, schemas: SCHEMAS }
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test skills/forge/test/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add skills/forge/forge.js skills/forge/test/forge.test.mjs
git commit -m "feat(forge): agent schemas + COMMON prompt template"
```

---

## Task 5: Detect phase + main entry/resume scaffold

**Files:**
- Modify: `skills/forge/forge.js`
- Modify: `skills/forge/test/forge.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
test('detect runs first and honors a mocked entry phase', async () => {
  const seq = []
  const { dispatches, result } = await runForge({
    args: { runStamp: 't', specPath: 'S', acceptancePath: 'F' },
    mockAgent: (rec) => {
      seq.push(rec.label)
      if (rec.label === 'detect') return { entry_phase: 'done', reason: 'fresh green smoke' }
      return {}
    },
  })
  assert.equal(dispatches[0].label, 'detect')
  assert.equal(dispatches[0].opts.schema.properties.entry_phase ? true : false, true)
  // entry_phase 'done' short-circuits to handoff/exit with no build dispatches
  assert.ok(!seq.includes('foundation'))
  assert.equal(result.entry, 'done')
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test skills/forge/test/`
Expected: FAIL.

- [ ] **Step 3: Add the detect phase + main skeleton**

Replace the trailing `return { done:false, ... }` with the detect call + a phase-ordered main that (for now) only routes on entry and returns. Add above the main:

```javascript
async function detect() {
  phase('Detect')
  if (A.startFrom) return { entry_phase: A.startFrom, reason: 'override' }
  return agent(p('resume detector', `Read on-disk Forge state (the plan checkboxes, green-lock transcript index, last deployed marker) WITHOUT modifying anything. Decide the earliest phase that still has work: foundation | build | harden | deploy | handoff | done. Return {entry_phase, reason}.`), { label: 'detect', phase: 'Detect', schema: SCHEMAS.DETECT })
}

const PHASE_ORDER = ['foundation', 'build', 'harden', 'deploy', 'handoff']
function atOrAfter(entry, target) { return PHASE_ORDER.indexOf(target) >= PHASE_ORDER.indexOf(entry) }
```

Then the main sequence (skeleton — phases filled in Tasks 6-9):

```javascript
const det = await detect()
const entry = det.entry_phase
log(`Forge entry: ${entry} (${det.reason}) · deploy=${DEPLOY} · designN=${DESIGN_N}`)
const result = { entry, stamp: STAMP, phases_run: [] }
if (entry === 'done') { result.done = true; result.note = 'already green'; return result }
// phase calls inserted here in later tasks
return result
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test skills/forge/test/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add skills/forge/forge.js skills/forge/test/forge.test.mjs
git commit -m "feat(forge): detect phase + resume-aware main skeleton"
```

---

## Task 6: Phase 1 — Foundation + tracer bullet

**Files:**
- Modify: `skills/forge/forge.js`
- Modify: `skills/forge/test/forge.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
test('foundation runs design tournament (DESIGN_N parallel) + pick + scaffold/tracer', async () => {
  const labels = []
  await runForge({
    args: { runStamp: 't', designN: 5, startFrom: 'foundation' },
    mockAgent: (rec) => {
      labels.push(rec.label)
      if (rec.label === 'detect') return { entry_phase: 'foundation', reason: 'o' }
      if (rec.label?.startsWith('design-')) return { file: rec.label + '.html', concept: 'c' }
      if (rec.label === 'design-pick') return { winner: 'design-1.html', rationale: 'r' }
      if (rec.label === 'foundation') return { boots_green: true, tracer_green: true, units: [{ id: '1', title: 't', files_predicted: ['a'] }] }
      return {}
    },
  })
  const designs = labels.filter((l) => l?.startsWith('design-') && l !== 'design-pick')
  assert.equal(designs.length, 5)
  assert.ok(labels.includes('design-pick'))
  assert.ok(labels.includes('foundation'))
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test skills/forge/test/`
Expected: FAIL.

- [ ] **Step 3: Implement `foundation()`**

```javascript
async function foundation() {
  phase('Foundation')
  // Design tournament (breadth). parallel() barrier: judge needs all candidates.
  const designs = (await parallel(Array.from({ length: DESIGN_N }, (_, i) => () =>
    agent(p(`design exploration ${i + 1}/${DESIGN_N}`, `Produce ONE self-contained HTML exploration of the product's primary page from ${SPEC}. Distinct direction from siblings. Native dark/light, no generic emoji. Write docs/forge/${STAMP}/design-${i + 1}.html with a concept comment on line 1. Return {file, concept}.`), { label: `design-${i + 1}`, phase: 'Foundation', schema: SCHEMAS.DESIGN })
  ))).filter(Boolean)
  const pick = await agent(p('design judge panel', `Score these ${designs.length} explorations against the brief in ${SPEC} + any reference cues. Distinct lenses (hierarchy, typography, restraint, fit-to-audience). Pick the winner, distill its tokens to .ai/forge/design.md, and return {winner, rationale, tokens_path}.\n${designs.map((d) => `- ${d.file}: ${d.concept}`).join('\n')}`), { label: 'design-pick', phase: 'Foundation', schema: SCHEMAS.PICK })
  // Architecture + scaffold + tracer bullet (one agent — sequential spine work).
  const f = await agent(p('foundation builder', `Pick the stack/architecture for ${SPEC} (use a known-good web recipe unless the spec is genuinely novel — set arch_novel accordingly). Scaffold the repo, get dev booting green, deploy a hello-world to get a rolling preview URL. Then build the TRACER BULLET: the single north-star flow end-to-end (auth+data+UI+deploy) and push it through the full oracle. Decompose the REMAINING work into units (id, title, files_predicted, depends_on, touches_ui). Use design tokens from ${pick.tokens_path || '.ai/forge/design.md'}. Return the FOUNDATION schema.`), { label: 'foundation', phase: 'Foundation', schema: SCHEMAS.FOUNDATION })
  if (f.preview_url) log(`▸ tracer live: ${f.preview_url}`)
  return f
}
```

Wire into main (after the `entry === 'done'` guard):

```javascript
let foundationResult
if (atOrAfter(entry, 'foundation')) { foundationResult = await foundation(); result.phases_run.push('foundation') }
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test skills/forge/test/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add skills/forge/forge.js skills/forge/test/forge.test.mjs
git commit -m "feat(forge): foundation phase — design tournament + tracer bullet"
```

---

## Task 7: Phase 2 — Continuous build (cohort pipeline + incremental oracle + adaptive branch)

**Files:**
- Modify: `skills/forge/forge.js`
- Modify: `skills/forge/test/forge.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
test('build dispatches one builder per unit (worktree-isolated) + incremental oracle', async () => {
  const labels = []
  await runForge({
    args: { runStamp: 't', startFrom: 'build' },
    mockAgent: (rec) => {
      labels.push(rec.label)
      if (rec.label === 'detect') return { entry_phase: 'build', reason: 'o' }
      if (rec.label === 'foundation') return { boots_green: true, tracer_green: true, units: [
        { id: '1', title: 'a', files_predicted: ['a.ts'], touches_ui: true },
        { id: '2', title: 'b', files_predicted: ['b.ts'] },
      ] }
      if (rec.label?.startsWith('build:')) return { unit_id: rec.label.split(':')[1], status: 'green', files_changed: ['x.ts'], flows_added: [{ id: 'f', touches: ['x.ts'] }], summary: 's' }
      if (rec.label?.startsWith('rolling:')) return { all_green: true, scores: { function: 1, desirability: 1, beauty: 1, a11y: 1, perf: 1, security: 1 } }
      return {}
    },
  })
  assert.ok(labels.includes('build:1'))
  assert.ok(labels.includes('build:2'))
  // each builder is worktree-isolated
  // (asserted via dispatch opts in the next assertion block)
})

test('builders request worktree isolation', async () => {
  const { dispatches } = await runForge({
    args: { runStamp: 't', startFrom: 'build' },
    mockAgent: (rec) => {
      if (rec.label === 'detect') return { entry_phase: 'build', reason: 'o' }
      if (rec.label === 'foundation') return { boots_green: true, tracer_green: true, units: [{ id: '1', title: 'a', files_predicted: ['a.ts'] }] }
      if (rec.label?.startsWith('build:')) return { unit_id: '1', status: 'green', files_changed: ['a.ts'], summary: 's' }
      if (rec.label?.startsWith('rolling:')) return { all_green: true, scores: { function: 1, desirability: 1, beauty: 1, a11y: 1, perf: 1, security: 1 } }
      return {}
    },
  })
  const b = dispatches.find((d) => d.label === 'build:1')
  assert.equal(b.opts.isolation, 'worktree')
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test skills/forge/test/`
Expected: FAIL.

- [ ] **Step 3: Implement `buildPhase(units)`**

The foundation result carries the unit list; on resume-into-build, re-read it. Build cohort-by-cohort; within a cohort, builders run in parallel (worktree-isolated); after each cohort integrates, run the incremental rolling oracle on impacted flows; branch on stall.

```javascript
function builderPrompt(u) {
  return p(`unit builder: ${u.id} — ${u.title}`, `Build ONLY unit ${u.id} in your own worktree off main. Follow TDD; write tests adversarially from ${FEATURE} (intent, not your code). Predicted files: ${(u.files_predicted || []).join(', ') || '(infer)'}. Derive PORT/DB_SCHEMA from the branch name. Run the unit's oracle slice (build/types/lint/unit/integration/e2e + browser-drive its flow). ${u.touches_ui ? 'Run a frontend-design pass.' : ''} Integrate to main only when green; record each flow it adds as a green-lock transcript (id + the routes/modules it touches). Return BUILD schema (status green|stalled|blocked, files_changed, flows_added).`)
}

async function buildPhase(units, greenFlows) {
  phase('Build')
  for (const cohort of packCohorts(units)) {
    let results = (await parallel(cohort.map((u) => () =>
      agent(builderPrompt(u), { label: `build:${u.id}`, phase: 'Build', schema: SCHEMAS.BUILD, isolation: 'worktree' })
    ))).filter(Boolean)
    // Adaptive branch on stall (STALL_K). One alternative-approach round.
    for (const r of results.filter((r) => r.status === 'stalled')) {
      const u = cohort.find((c) => c.id === r.unit_id)
      const alt = await agent(`${builderPrompt(u)}\n\nThe straightforward approach stalled after ${STALL_K} repairs. Take a DIFFERENT approach (different lib/pattern/decomposition). Return BUILD schema.`, { label: `build:${u.id}#alt`, phase: 'Build', schema: SCHEMAS.BUILD, isolation: 'worktree' })
      if (alt) Object.assign(r, alt)
    }
    // Collect new flows; incremental rolling oracle on impacted flows + smoke.
    const changed = results.flatMap((r) => r.files_changed || [])
    for (const r of results) greenFlows.push(...(r.flows_added || []))
    const impacted = selectImpactedFlows(changed, greenFlows)
    await agent(p('incremental rolling oracle', `Re-drive ONLY these previously-green flows that this cohort's changes (${changed.join(', ')}) can affect, plus a cheap whole-app smoke: ${impacted.map((f) => f.id).join(', ') || '(none → smoke only)'}. Replay their green-lock transcripts in a real browser. Repair any regression before returning. Return ORACLE schema.`), { label: `rolling:${cohort.map((c) => c.id).join('-')}`, phase: 'Build', schema: SCHEMAS.ORACLE })
  }
}
```

Wire into main:

```javascript
const greenFlows = []
if (atOrAfter(entry, 'build')) {
  if (!foundationResult) foundationResult = await agent(p('plan reader', `Read the existing Forge plan + green-lock index (do not regenerate); return FOUNDATION schema for units not yet green.`), { label: 'foundation', phase: 'Foundation', schema: SCHEMAS.FOUNDATION })
  await buildPhase(foundationResult.units || [], greenFlows)
  result.phases_run.push('build')
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test skills/forge/test/`
Expected: PASS (both build tests).

- [ ] **Step 5: Commit**

```bash
git add skills/forge/forge.js skills/forge/test/forge.test.mjs
git commit -m "feat(forge): continuous build — cohort pipeline, incremental oracle, branch-on-stall"
```

---

## Task 8: Phase 3 — Harden to clean streak + beauty loop + brake

**Files:**
- Modify: `skills/forge/forge.js`
- Modify: `skills/forge/test/forge.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
test('harden loops until CLEAN_STREAK_N consecutive all_green, repairing between', async () => {
  let call = 0
  const labels = []
  await runForge({
    args: { runStamp: 't', startFrom: 'harden', cleanStreakN: 2 },
    mockAgent: (rec) => {
      labels.push(rec.label)
      if (rec.label === 'detect') return { entry_phase: 'harden', reason: 'o' }
      if (rec.label === 'oracle') {
        call++
        // fail once (triggers repair), then two clean → streak of 2
        const green = call >= 2
        return { all_green: green, scores: { function: green ? 1 : 0.6, desirability: 0.9, beauty: 0.9, a11y: 0.9, perf: 0.9, security: 1 }, failures: green ? [] : ['bug'] }
      }
      if (rec.label === 'repair') return { fixed: true, files_changed: ['x'] }
      if (rec.label === 'beauty') return { all_green: true, scores: { function: 1, desirability: 1, beauty: 0.95, a11y: 1, perf: 1, security: 1 } }
      return {}
    },
  })
  assert.ok(labels.filter((l) => l === 'oracle').length >= 3) // 1 fail + 2 clean
  assert.ok(labels.includes('repair'))
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test skills/forge/test/`
Expected: FAIL.

- [ ] **Step 3: Implement `harden()`**

Full-oracle loop until N consecutive greens; repair on any failure (resets the streak); then the beauty loop governed by the brake.

```javascript
async function fullOracle(label) {
  return agent(p('full oracle', `Run the COMPLETE 7-layer oracle against the whole app: static (types/lint/audit/secret-scan), tests (mutation-checked on core modules, determinism harness, requirement-coverage vs ${FEATURE}), runtime (boots clean, real browser drives EVERY user story + adversarial break-it QA), quality (aesthetic vs design.md + a11y WCAG + perf budget), security (red-team the running app), desirability (fresh-eyes acceptance reading only ${SPEC}+${FEATURE}, as 2-3 personas vs north-star). Replay ALL green-lock transcripts. Return ORACLE schema with per-category scores.`), { label, phase: 'Harden', schema: SCHEMAS.ORACLE })
}

async function harden() {
  phase('Harden')
  let streak = 0
  while (streak < CLEAN_STREAK_N) {
    const o = await fullOracle('oracle')
    if (o.all_green) { streak++; continue }
    streak = 0
    await agent(p('repairer', `The oracle reported failures: ${(o.failures || []).join('; ')}. Fix the SMALLEST root cause for each (code or test), re-run the affected slice, integrate. Return REPAIR schema.`), { label: 'repair', phase: 'Harden', schema: SCHEMAS.REPAIR })
  }
  // Beauty loop, governed by the brake (convergence OR ceiling).
  const history = []
  while (true) {
    const b = await agent(p('beauty refiner', `Screenshot every screen; a diverse aesthetic panel scores vs .ai/forge/design.md + references + named heuristics (micro-interactions, empty/loading/error states, responsive, dark mode, motion). Apply targeted refinements, then RE-RUN the visual AND functional oracle (polish must not break behavior). Return ORACLE schema.`), { label: 'beauty', phase: 'Harden', schema: SCHEMAS.ORACLE })
    history.push(composite(b.scores))
    if (convergenceReached(history)) { log(`brake: beauty converged at ${history.at(-1).toFixed(3)}`); break }
    if (budget && budget.total && budget.remaining() < 50_000) { log('brake: ceiling'); break }
  }
}
```

Wire into main:

```javascript
if (atOrAfter(entry, 'harden')) { await harden(); result.phases_run.push('harden') }
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test skills/forge/test/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add skills/forge/forge.js skills/forge/test/forge.test.mjs
git commit -m "feat(forge): harden-to-clean-streak + beauty loop with convergence brake"
```

---

## Task 9: Phase 4 deploy + prod re-verify, Phase 5 handoff, walk-away assertion

**Files:**
- Modify: `skills/forge/forge.js`
- Modify: `skills/forge/test/forge.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
test('full walk-away run reaches handoff with NO checkpoint/return-early prompts', async () => {
  const { result, dispatches } = await runForge({
    args: { runStamp: 't', startFrom: 'foundation', creds: true },
    mockAgent: (rec) => {
      if (rec.label === 'detect') return { entry_phase: 'foundation', reason: 'o' }
      if (rec.label?.startsWith('design-')) return { file: 'd.html', concept: 'c' }
      if (rec.label === 'design-pick') return { winner: 'd.html', rationale: 'r' }
      if (rec.label === 'foundation') return { boots_green: true, tracer_green: true, units: [{ id: '1', title: 'a', files_predicted: ['a.ts'] }] }
      if (rec.label?.startsWith('build:')) return { unit_id: '1', status: 'green', files_changed: ['a.ts'], summary: 's' }
      if (rec.label?.startsWith('rolling:')) return { all_green: true, scores: { function: 1, desirability: 1, beauty: 1, a11y: 1, perf: 1, security: 1 } }
      if (rec.label === 'oracle') return { all_green: true, scores: { function: 1, desirability: 1, beauty: 1, a11y: 1, perf: 1, security: 1 } }
      if (rec.label === 'beauty') return { all_green: true, scores: { function: 1, desirability: 1, beauty: 0.99, a11y: 1, perf: 1, security: 1 } }
      if (rec.label === 'deploy') return { url: 'https://x', prod_oracle_green: true }
      if (rec.label === 'handoff') return { report_path: 'r.md', url: 'https://x', evidence_complete: true }
      return {}
    },
  })
  assert.equal(result.done, true)
  assert.deepEqual(result.phases_run, ['foundation', 'build', 'harden', 'deploy', 'handoff'])
  // walk-away: the workflow never returns a {kind:'checkpoint'} object
  assert.equal(result.kind, undefined)
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test skills/forge/test/`
Expected: FAIL.

- [ ] **Step 3: Implement `deployPhase()` + `handoff()` and finish main**

```javascript
async function deployPhase() {
  phase('Deploy')
  return agent(p('deployer + prod verifier', `${DEPLOY === 'prod' ? 'Deploy to the real host using the provided creds.' : 'No creds → skip remote deploy; record a screencast walkthrough of every verified flow instead.'} Then RE-RUN the full 7-layer oracle against the ${DEPLOY === 'prod' ? 'deployed URL' : 'local production build'} to catch SSR/edge/env-only breakage. Return DEPLOY schema.`), { label: 'deploy', phase: 'Deploy', schema: SCHEMAS.DEPLOY })
}

async function handoff(dep) {
  phase('Handoff')
  return agent(p('handoff assembler', `Assemble the delivery package at .ai/forge/DELIVERY.md: per-requirement evidence (a clip/screenshot of the agent driving each ${FEATURE} scenario), the composite scorecard, an EVIDENCE dossier (per-flow evidence strength — NOT a confidence %), decisions + the alternatives considered & why rejected, known limitations, honest effort/cost vs the ceiling, lessons learned, a ~60s screencast, and a maintainability kit (architecture map + where-to-edit-what + ${SPEC} + plan). Confirm the delivered app ships error tracking + structured logging + a health endpoint. Live URL: ${dep.url || '(local)'}. Return HANDOFF schema.`), { label: 'handoff', phase: 'Handoff', schema: SCHEMAS.HANDOFF })
}
```

Finish main (replace the trailing `return result`):

```javascript
let dep
if (atOrAfter(entry, 'deploy')) { dep = await deployPhase(); result.phases_run.push('deploy') }
let hand
if (atOrAfter(entry, 'handoff')) { hand = await handoff(dep || {}); result.phases_run.push('handoff') }
result.done = true
result.url = (dep && dep.url) || (hand && hand.url)
result.report = hand && hand.report_path
result.summary = `Forge complete · phases ${result.phases_run.join(',')} · app at ${result.url || '(local — see DELIVERY.md)'}`
log(result.summary)
return result
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test skills/forge/test/`
Expected: PASS (all tests).

- [ ] **Step 5: Syntax-check + full suite**

Run:
```bash
node -e 'const fs=require("fs"),vm=require("vm");let s=fs.readFileSync("skills/forge/forge.js","utf8").replace(/export const meta/,"const meta");new vm.Script("async function __f(){\n"+s+"\n}");console.log("syntax ok")'
node --test skills/forge/test/
```
Expected: `syntax ok` + all tests PASS.

- [ ] **Step 6: Commit**

```bash
git add skills/forge/forge.js skills/forge/test/forge.test.mjs
git commit -m "feat(forge): deploy+prod-verify, handoff, full walk-away run green"
```

---

## Task 10: The intake wrapper skill (`SKILL.md`)

**Files:**
- Create: `skills/forge/SKILL.md`

- [ ] **Step 1: Write the skill**

Frontmatter + body. The body is instructions to the main-loop agent (it does the things a workflow can't: prompt the user, then launch).

````markdown
---
name: forge
description: Build a complete, beautiful, VERIFIED web app autonomously via the Forge workflow engine — walk-away mode. You do one excellent intake (it proposes a full spec you redline, builds a clickable prototype, captures a budget ceiling), then it runs detached for hours/days through a continuous closed verification loop and hands back a deployed app with courtroom-grade proof it works first-shot. Use when the user says "forge me an app", "build it and don't bother me", "I want a finished, verified app", "walk-away build", "build X and wake me when it's done", or wants a hands-off autonomous build with a hard first-shot guarantee.
---

# forge — pre-launch intake + launcher for the Forge workflow

Forge is a Workflow (`forge.js`, bundled in this skill). Plugins can't register workflows, so this
skill copies it into the project and runs the one thing a detached workflow cannot: the human intake.
**Claude Code only** (needs the `Workflow` tool); if `Workflow` is unavailable, route the user to
`00-build-app`. Full architecture: `references/architecture.md`.

## Step 1 — Bootstrap (idempotent)

```bash
mkdir -p .claude/workflows .ai/forge
SRC="${CLAUDE_PLUGIN_ROOT:-/nonexistent}/skills/forge/forge.js"
[ -f "$SRC" ] || SRC="$(find "$HOME/.claude/plugins" -path '*autonomous-appbuilder*/skills/forge/forge.js' 2>/dev/null | sort -V | tail -1)"
[ -f "$SRC" ] && cp "$SRC" .claude/workflows/forge.js && echo "✅ forge workflow ready" || echo "❌ locate forge.js — use scriptPath fallback"
```

## Step 2 — Tool preflight (hard blockers)

`node>=20`, `pnpm>=10`, `git`, `gh auth status`, and a browser-driving MCP (the oracle drives every
flow). Print a one-line readiness report; stop on any hard blocker.

## Step 3 — The intake (react, don't author)

This is the ONLY human touchpoint — make it count. From the user's idea:
1. **Research** any reference site/URL they mention; pull brand/aesthetic cues.
2. **Propose a complete, opinionated spec** (don't interrogate). Use `AskUserQuestion` only to redline
   it — purpose, primary users, the 2–5 must-have flows, data, integrations, aesthetic, off-limits,
   deploy creds (optional), notify channel, north-star sentence.
3. Write `.ai/forge/SPEC.md` (the contract) and `.ai/forge/acceptance.feature` (Gherkin scenarios —
   the single source of truth for tests + coverage + acceptance).
4. Generate a **clickable static prototype** (3–4 key screens, throwaway HTML) and show it.
5. Capture an **effort ceiling** (time/cost) and the notify channel. Seed an empty
   `.ai/forge/STEERING.md`.
6. Present SPEC + prototype for **one sign-off**. That sign-off is the launch button — there are no
   mid-run gates (walk-away).

## Step 4 — Launch (detached)

Stamp a `runStamp` (the script can't call `Date.now()`), then:

```
Workflow({ name: 'forge', args: {
  runStamp: '<stamp>',
  specPath: '.ai/forge/SPEC.md', acceptancePath: '.ai/forge/acceptance.feature', steeringPath: '.ai/forge/STEERING.md',
  creds: <true if deploy creds provided>, deploy: '<prod|local>',
  designN: 6, cleanStreakN: 2
}})
```

Tell the user: it's running detached; they can peek via `/workflows` or the rolling preview URL once
the tracer bullet is live, drop notes into `.ai/forge/STEERING.md` anytime (folded in at milestones),
and you'll notify them on completion.

## Step 5 — On completion

The workflow returns `{ done:true, url, report, summary }`. Notify the user via their chosen channel
with the live URL + `report` path (`.ai/forge/DELIVERY.md`). Offer **one free revision round** (a
free-form tweak re-runs just that slice). If a checkpoint/blocked state returns instead, relay it.

## Resume

Killed mid-run? Re-launch with `resumeFromRunId` (same session) or just re-invoke — the workflow's
detect phase reconstructs the entry point from on-disk green state.
````

- [ ] **Step 2: Validate frontmatter + bash**

Run:
```bash
head -3 skills/forge/SKILL.md
bash -n <(sed -n '/```bash/,/```/p' skills/forge/SKILL.md | grep -v '```')  # smoke: no bash syntax error
```
Expected: frontmatter shows `name: forge`; no bash syntax error.

- [ ] **Step 3: Commit**

```bash
git add skills/forge/SKILL.md
git commit -m "feat(forge): intake wrapper skill (bootstrap + react-dont-author intake + launch)"
```

---

## Task 11: Architecture reference doc

**Files:**
- Create: `skills/forge/references/architecture.md`

- [ ] **Step 1: Write it** — a condensed version of the spec's engine/oracle/handoff sections + the full `args` table from `forge.js`, ending with a pointer: "Full design rationale: `docs/superpowers/specs/2026-05-29-forge-app-builder-design.md`." Keep < 150 lines.

- [ ] **Step 2: Commit**

```bash
git add skills/forge/references/architecture.md
git commit -m "docs(forge): architecture + args reference for the skill"
```

---

## Task 12: Packaging — symlink, version bump, docs

**Files:**
- Create: `.claude/workflows/forge.js` (symlink)
- Modify: `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`, `CHANGELOG.md`, `README.md`, `skills/README.md`

- [ ] **Step 1: Symlink for local dogfooding**

```bash
cd .claude/workflows && ln -sf ../../skills/forge/forge.js forge.js && cd -
test -f .claude/workflows/forge.js && head -1 .claude/workflows/forge.js
```
Expected: prints `export const meta = {` through the symlink.

- [ ] **Step 2: Bump both manifests to `0.3.0`** and extend the description to mention Forge (the walk-away, verification-loop builder). Edit `version` and `description` in `.claude-plugin/plugin.json` and `.codex-plugin/plugin.json`.

- [ ] **Step 3: CHANGELOG** — add a `## [0.3.0] — 2026-05-29` section under the format used by prior entries, describing the `forge` skill + workflow (walk-away, continuous closed loop, 7-layer oracle, trustworthy-green, tracer bullet, brake).

- [ ] **Step 4: README + skills/README** — add a row for `forge` under the "Deterministic Workflow variant" area (it's a *second* workflow), noting it's the walk-away/verification-loop builder distinct from `build-app` and `00-build-app`.

- [ ] **Step 5: Commit**

```bash
git add .claude/workflows/forge.js .claude-plugin/plugin.json .codex-plugin/plugin.json CHANGELOG.md README.md skills/README.md
git commit -m "chore(forge): package — symlink, v0.3.0, changelog + readme"
```

---

## Task 13: Final validation + live smoke offer

**Files:** none (verification only)

- [ ] **Step 1: Full local gate**

Run:
```bash
node --test skills/forge/test/
node -e 'const fs=require("fs"),vm=require("vm");let s=fs.readFileSync("skills/forge/forge.js","utf8").replace(/export const meta/,"const meta");new vm.Script("async function __f(){\n"+s+"\n}");console.log("syntax ok")'
git ls-files -s .claude/workflows/forge.js   # confirm mode 120000 (symlink)
```
Expected: all tests PASS · `syntax ok` · symlink mode `120000`.

- [ ] **Step 2: Live smoke (real acceptance — needs user go-ahead)**

The mock harness proves orchestration *shape*; only a real run proves it *builds*. With the user's
go-ahead, invoke the `forge` skill against a throwaway idea (e.g. "a single-page markdown notepad with
localStorage") and watch the first two milestones (tracer bullet live + first cohort) via `/workflows`.
Do NOT run unattended for days on the first smoke — kill after the tracer bullet verifies, inspect the
preview URL + `.ai/forge/` artifacts.

- [ ] **Step 3: Final commit (if smoke surfaced fixes)**

```bash
git add -A && git commit -m "fix(forge): address findings from first live smoke"
```

---

## Self-review

- **Spec coverage:** walk-away UX (Task 10 intake + launch + completion) · continuous closed loop (Tasks 7-8) · tracer bullet (Task 6) · 7-layer oracle incl. red-team & desirability (Task 8 `fullOracle`) · trustworthy-green / adversarial tests / determinism (encoded in builder + oracle prompts, Tasks 7-8) · living spec `acceptance.feature` (Task 10 + consumed in prompts) · incremental rolling oracle (Task 7) · brake/convergence (Task 8) · scope sentinel (COMMON, Task 4) · deploy+prod re-verify (Task 9) · evidence dossier + maintainability + observability (Task 9 handoff) · resume (Task 5 detect) · packaging like build-app-workflow (Tasks 10-12). Deferred-to-v2 items (experience base, live two-way doors) are correctly absent.
- **Placeholder scan:** all code steps contain full code; prompt bodies are complete strings built via `p()`, not "similar to spec". Task 11 is prose-doc (acceptable — it's a reference doc, content outlined). No TBD/TODO.
- **Type consistency:** schema names (`SCHEMAS.FOUNDATION`, `.BUILD`, `.ORACLE`, …) and helper names (`packCohorts`, `mergeOrder`, `composite`, `convergenceReached`, `selectImpactedFlows`) are used identically across Tasks 2-9. `units`/`flows_added`/`files_changed`/`scores`/`all_green` field names match between schemas and consumers.
- **Test reality check:** the harness mocks `agent`/`parallel`/`pipeline`; tests assert dispatch shape, not real builds. This is the honest ceiling of automated testing for a workflow; Task 13 Step 2 is the real acceptance.
