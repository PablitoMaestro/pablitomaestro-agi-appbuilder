import { test } from 'node:test'
import assert from 'node:assert/strict'
import { internals, runForge } from './harness.mjs'

const GREEN = { function: 1, desirability: 1, beauty: 1, a11y: 1, perf: 1, security: 1 }
// Values returned across the vm realm boundary carry the vm's Array/Object
// prototypes, which assert/strict's deepEqual rejects. Normalize to host plain values.
const plain = (v) => JSON.parse(JSON.stringify(v))

// ── Task 2/3: pure internals ──────────────────────────────────────────────────
test('exposes pure internals via __exportInternals', async () => {
  const i = await internals()
  for (const fn of ['packCohorts', 'mergeOrder', 'convergenceReached', 'selectImpactedFlows', 'composite']) {
    assert.equal(typeof i[fn], 'function', fn)
  }
})

test('packCohorts keeps file-disjoint tasks together, separates overlaps', async () => {
  const { packCohorts } = await internals()
  const c = packCohorts([
    { id: '1', files_predicted: ['a.ts'] },
    { id: '2', files_predicted: ['b.ts'] },
    { id: '3', files_predicted: ['a.ts'] },
    { id: '4', files_predicted: [] },
  ])
  assert.deepEqual(plain(c[0].map((t) => t.id)), ['1', '2'])
  assert.deepEqual(plain(c[1].map((t) => t.id)), ['3'])
  assert.deepEqual(plain(c[2].map((t) => t.id)), ['4'])
})

test('mergeOrder puts dependencies before dependents', async () => {
  const { mergeOrder } = await internals()
  const o = mergeOrder([{ id: '2', depends_on: ['1'] }, { id: '1', depends_on: [] }])
  assert.deepEqual(plain(o.map((t) => t.id)), ['1', '2'])
})

test('composite applies weights and sums to the score', async () => {
  const { composite } = await internals()
  assert.ok(Math.abs(composite(GREEN) - 1.0) < 1e-9)
})

test('convergenceReached true only after a flat window', async () => {
  const { convergenceReached } = await internals()
  assert.equal(convergenceReached([0.5, 0.8, 0.9]), false)
  assert.equal(convergenceReached([0.9, 0.905, 0.908]), true)
})

test('selectImpactedFlows returns only flows touching changed files', async () => {
  const { selectImpactedFlows } = await internals()
  const flows = [{ id: 'checkout', touches: ['cart.ts'] }, { id: 'login', touches: ['auth.ts'] }]
  assert.deepEqual(selectImpactedFlows(['cart.ts'], flows).map((f) => f.id), ['checkout'])
})

// ── Regression: the Workflow runtime can deliver `args` as a JSON STRING ──────
// (confirmed via a live probe). The workflow must parse it, or every arg falls
// back to defaults (the live-smoke bug: designN:2 → 6, runStamp ignored).
test('args delivered as a JSON string are parsed and honored', async () => {
  const labels = []
  await runForge({
    args: JSON.stringify({ runStamp: 't', designN: 3, startFrom: 'foundation', stopAfter: 'foundation' }),
    mockAgent: (rec) => {
      labels.push(rec.label)
      if (rec.label === 'detect') return { entry_phase: 'foundation', reason: 'o' }
      if (rec.label.startsWith('design-') && rec.label !== 'design-pick') return { file: 'd.html', concept: 'c' }
      if (rec.label === 'design-pick') return { winner: 'd.html', rationale: 'r' }
      if (rec.label === 'foundation') return { boots_green: true, tracer_green: true, units: [] }
      return {}
    },
  })
  const designs = labels.filter((l) => l.startsWith('design-') && l !== 'design-pick')
  assert.equal(designs.length, 3, 'designN:3 from a stringified args object must be honored (not the default 6)')
})

// ── Task 4: schemas ───────────────────────────────────────────────────────────
test('all schemas are well-formed objects with type+properties+required', async () => {
  const { schemas } = await internals()
  for (const [name, s] of Object.entries(schemas)) {
    assert.equal(s.type, 'object', `${name}.type`)
    assert.ok(s.properties && Object.keys(s.properties).length, `${name}.properties`)
    assert.ok(Array.isArray(s.required), `${name}.required`)
  }
  assert.ok(schemas.ORACLE.properties.scores)
  assert.ok(schemas.ORACLE.properties.all_green)
})

// ── Task 5: detect ─────────────────────────────────────────────────────────────
test('detect runs first and honors a mocked "done" entry phase', async () => {
  const seq = []
  const { dispatches, result } = await runForge({
    args: { runStamp: 't' },
    mockAgent: (rec) => {
      seq.push(rec.label)
      if (rec.label === 'detect') return { entry_phase: 'done', reason: 'fresh green smoke' }
      return {}
    },
  })
  assert.equal(dispatches[0].label, 'detect')
  assert.ok(dispatches[0].opts.schema.properties.entry_phase)
  assert.ok(!seq.includes('foundation'))
  assert.equal(result.entry, 'done')
  assert.equal(result.done, true)
})

// ── Task 6: foundation ──────────────────────────────────────────────────────────
test('foundation runs design tournament (DESIGN_N parallel) + pick + foundation builder', async () => {
  const labels = []
  await runForge({
    args: { runStamp: 't', designN: 5, startFrom: 'foundation', stopAfter: 'foundation' },
    mockAgent: (rec) => {
      labels.push(rec.label)
      if (rec.label === 'detect') return { entry_phase: 'foundation', reason: 'o' }
      if (rec.label.startsWith('design-') && rec.label !== 'design-pick') return { file: rec.label + '.html', concept: 'c' }
      if (rec.label === 'design-pick') return { winner: 'design-1.html', rationale: 'r', tokens_path: '.ai/forge/design.md' }
      if (rec.label === 'foundation') return { boots_green: true, tracer_green: true, units: [{ id: '1', title: 't', files_predicted: ['a'] }] }
      return {}
    },
  })
  const designs = labels.filter((l) => l.startsWith('design-') && l !== 'design-pick')
  assert.equal(designs.length, 5)
  assert.ok(labels.includes('design-pick'))
  assert.ok(labels.includes('foundation'))
})

// ── Task 7: continuous build ─────────────────────────────────────────────────────
test('build dispatches one builder per unit + a rolling oracle', async () => {
  const labels = []
  await runForge({
    args: { runStamp: 't', startFrom: 'build', stopAfter: 'build' },
    mockAgent: (rec) => {
      labels.push(rec.label)
      if (rec.label === 'detect') return { entry_phase: 'build', reason: 'o' }
      if (rec.label === 'foundation') return { boots_green: true, tracer_green: true, units: [
        { id: '1', title: 'a', files_predicted: ['a.ts'], touches_ui: true },
        { id: '2', title: 'b', files_predicted: ['b.ts'] },
      ] }
      if (rec.label.startsWith('build:')) return { unit_id: rec.label.split(':')[1], status: 'green', branch: 'feature/forge-' + rec.label.split(':')[1], files_changed: ['x.ts'], flows_added: [{ id: 'f', touches: ['x.ts'] }], summary: 's' }
      if (rec.label.startsWith('merge:')) return { merged: [{ unit_id: '1' }, { unit_id: '2' }], halted: false }
      if (rec.label.startsWith('rolling:')) return { all_green: true, scores: GREEN }
      return {}
    },
  })
  assert.ok(labels.includes('build:1'))
  assert.ok(labels.includes('build:2'))
  assert.ok(labels.some((l) => l.startsWith('merge:')), 'a merge-train dispatch lands the cohort')
  assert.ok(labels.some((l) => l.startsWith('rolling:')))
})

test('merge train lists branches in dependency order (deps first)', async () => {
  const { dispatches } = await runForge({
    args: { runStamp: 't', startFrom: 'build', stopAfter: 'build' },
    mockAgent: (rec) => {
      if (rec.label === 'detect') return { entry_phase: 'build', reason: 'o' }
      if (rec.label === 'foundation') return { boots_green: true, tracer_green: true, units: [
        { id: '2', title: 'b', files_predicted: ['b.ts'], depends_on: ['1'] },
        { id: '1', title: 'a', files_predicted: ['a.ts'] },
      ] }
      if (rec.label.startsWith('build:')) { const id = rec.label.split(':')[1]; return { unit_id: id, status: 'green', branch: 'feature/forge-' + id, files_changed: [id + '.ts'], summary: 's' } }
      if (rec.label.startsWith('merge:')) return { merged: [], halted: false }
      if (rec.label.startsWith('rolling:')) return { all_green: true, scores: GREEN }
      return {}
    },
  })
  const merge = dispatches.find((d) => d.label && d.label.startsWith('merge:'))
  assert.ok(merge, 'merge-train dispatched')
  // units 1 and 2 are file-disjoint → same cohort; 2 depends_on 1 → 1 listed first
  assert.ok(merge.prompt.indexOf('feature/forge-1') < merge.prompt.indexOf('feature/forge-2'))
})

test('builders request worktree isolation', async () => {
  const { dispatches } = await runForge({
    args: { runStamp: 't', startFrom: 'build', stopAfter: 'build' },
    mockAgent: (rec) => {
      if (rec.label === 'detect') return { entry_phase: 'build', reason: 'o' }
      if (rec.label === 'foundation') return { boots_green: true, tracer_green: true, units: [{ id: '1', title: 'a', files_predicted: ['a.ts'] }] }
      if (rec.label.startsWith('build:')) return { unit_id: '1', status: 'green', files_changed: ['a.ts'], summary: 's' }
      if (rec.label.startsWith('rolling:')) return { all_green: true, scores: GREEN }
      return {}
    },
  })
  const b = dispatches.find((d) => d.label === 'build:1')
  assert.equal(b.opts.isolation, 'worktree')
})

// ── Task 8: harden ────────────────────────────────────────────────────────────
test('harden loops until CLEAN_STREAK_N consecutive greens, repairing between', async () => {
  let call = 0
  const labels = []
  await runForge({
    args: { runStamp: 't', startFrom: 'harden', stopAfter: 'harden', cleanStreakN: 2 },
    mockAgent: (rec) => {
      labels.push(rec.label)
      if (rec.label === 'detect') return { entry_phase: 'harden', reason: 'o' }
      if (rec.label === 'oracle') {
        call++
        const green = call >= 2
        return { all_green: green, scores: { ...GREEN, function: green ? 1 : 0.6 }, failures: green ? [] : ['bug'] }
      }
      if (rec.label === 'repair') return { fixed: true, files_changed: ['x'] }
      if (rec.label === 'beauty') return { all_green: true, scores: { ...GREEN, beauty: 0.95 } }
      return {}
    },
  })
  assert.ok(labels.filter((l) => l === 'oracle').length >= 3)
  assert.ok(labels.includes('repair'))
})

// ── Task 9: full walk-away run ───────────────────────────────────────────────────
test('full walk-away run reaches handoff with NO checkpoint/early-return', async () => {
  const { result } = await runForge({
    args: { runStamp: 't', startFrom: 'foundation', creds: true },
    mockAgent: (rec) => {
      if (rec.label === 'detect') return { entry_phase: 'foundation', reason: 'o' }
      if (rec.label.startsWith('design-') && rec.label !== 'design-pick') return { file: 'd.html', concept: 'c' }
      if (rec.label === 'design-pick') return { winner: 'd.html', rationale: 'r' }
      if (rec.label === 'foundation') return { boots_green: true, tracer_green: true, units: [{ id: '1', title: 'a', files_predicted: ['a.ts'] }] }
      if (rec.label.startsWith('build:')) return { unit_id: '1', status: 'green', files_changed: ['a.ts'], summary: 's' }
      if (rec.label.startsWith('rolling:')) return { all_green: true, scores: GREEN }
      if (rec.label === 'oracle') return { all_green: true, scores: GREEN }
      if (rec.label === 'beauty') return { all_green: true, scores: { ...GREEN, beauty: 0.99 } }
      if (rec.label === 'deploy') return { url: 'https://x', prod_oracle_green: true }
      if (rec.label === 'handoff') return { report_path: 'r.md', url: 'https://x', evidence_complete: true }
      return {}
    },
  })
  assert.equal(result.done, true)
  assert.deepEqual(plain(result.phases_run), ['foundation', 'build', 'harden', 'deploy', 'handoff'])
  assert.equal(result.kind, undefined)
  assert.equal(result.url, 'https://x')
})
