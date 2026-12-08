import assert from 'node:assert/strict'
import vm from 'node:vm'
import { obfuscate } from '../src/index.js'

export function snapshot(value, seen = new Set()) {
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return { number: 'NaN' }
    if (!Number.isFinite(value)) return { number: String(value) }
    if (Object.is(value, -0)) return { number: '-0' }
  }
  if (value === undefined) return { undefined: true }
  if (typeof value === 'bigint') return { bigint: String(value) }
  if (!value || typeof value !== 'object') return value
  if (seen.has(value)) return { circular: true }
  seen.add(value)
  const result = Array.isArray(value)
    ? Array.from({ length: value.length }, (_, i) => i in value ? snapshot(value[i], seen) : { hole: true })
    : Object.fromEntries(Object.keys(value).map(k => [k, snapshot(value[k], seen)]))
  seen.delete(value)
  return result
}

export function execute(code) {
  const logs = []
  const context = vm.createContext({ result: undefined, console: { log: (...args) => logs.push(snapshot(args)) } })
  let error = null
  try {
    new vm.Script(code).runInContext(context, { timeout: 2000 })
  } catch (e) {
    error = e instanceof Object || (e && typeof e === 'object')
      ? { name: e.name, message: e.message }
      : { thrown: snapshot(e) }
  }
  return { logs, result: snapshot(context.result), error }
}

export function same(source) {
  const expected = execute(source)
  for (const controlFlow of [false, true, true]) {
    assert.deepEqual(execute(obfuscate(source, { controlFlow }).code), expected, source)
  }
}
