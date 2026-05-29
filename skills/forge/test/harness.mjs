// Dev-time test harness for forge.js.
// Loads the workflow, wraps its body the way the Workflow runtime does (async fn,
// top-level await + return legal), and injects mock globals so we can exercise
// orchestration logic without spawning real agents.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const FORGE = join(here, '..', 'forge.js')

export function wrapForge() {
  const src = readFileSync(FORGE, 'utf8').replace(/^export const meta/m, 'const meta')
  return `async function __forge(){\n${src}\n}\n__forge`
}

// Run the workflow body with mock globals. `mockAgent(rec, index)` returns the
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

  const ctx = vm.createContext({
    agent, parallel, pipeline, phase, log, budget, args,
    console, JSON, Math, Array, Object, String, Number, Boolean, Promise,
  })
  const factory = vm.runInContext(wrapForge(), ctx, { filename: 'forge.js' })
  const result = await factory()
  return { result, dispatches, logs, phases }
}

// Convenience: grab the pure internals (forge.js exposes them on __exportInternals).
export async function internals() {
  const { result } = await runForge({ args: { __exportInternals: true } })
  return result
}
