import test from 'node:test'
import assert from 'node:assert/strict'
import { obfuscate, ObfuscationError } from '../src/index.js'

const REJECTED = [
  ['class A {}', 'class syntax'],
  ['for (var k in {a: 1}) {}', 'for-in'],
  ['for (var v of [1]) {}', 'for-of'],
  ['var { a } = { a: 1 }', 'destructuring'],
  ['var [a] = [1]', 'destructuring'],
  ['async function f() {}', 'async functions'],
  ['function* g() {}', 'generators'],
  ['import x from "y"', 'ES modules'],
  ['var a = eval("1")', 'eval'],
  ['with ({}) {}', 'with'],
  ['var f = new Function("return 1")', 'Function constructor'],
  ['var a = [1, ...b]', 'spread'],
  ['function f(...rest) {}', 'only simple identifier parameters'],
  ['var a = b?.c', 'optional chaining'],
  ['var f = (a = 1) => a', 'only simple identifier parameters'],
  ['var o = { get a() { return 1 } }', 'getters and setters'],
  ['var n = 10n', 'BigInt'],
  ['var a = 1; a &&= 2', 'logical assignment'],
  ['label: for (;;) { break label }', 'labelled statements'],
  ['var tag = String.raw`x`', 'tagged templates'],
  ['var s = 1; s++ ;; debugger', null]
]

for (const [source, expected] of REJECTED) {
  test(`rejects ${JSON.stringify(source)}`, () => {
    if (expected === null) {
      assert.doesNotThrow(() => obfuscate(source))
      return
    }
    assert.throws(
      () => obfuscate(source),
      (error) => {
        assert.ok(error instanceof ObfuscationError, `expected ObfuscationError, got ${error}`)
        assert.equal(error.code, 'UNSUPPORTED_SYNTAX')
        assert.match(error.message, new RegExp(expected), source)
        return true
      }
    )
  })
}

test('syntax errors include a location and do not crash', () => {
  try {
    obfuscate('var a = ;')
    assert.fail('expected a parse error')
  } catch (error) {
    assert.equal(error.code, 'PARSE_ERROR')
    assert.equal(error.line, 1)
    assert.equal(typeof error.column, 'number')
  }
})

test('errors carry the line of the offending node', () => {
  try {
    obfuscate('var ok = 1\nclass Late {}')
    assert.fail('expected a rejection')
  } catch (error) {
    assert.equal(error.line, 2)
    assert.equal(error.column, 0)
  }
})

test('empty source is accepted and produces a valid program', () => {
  const { code, stats } = obfuscate('')
  assert.equal(stats.functions, 1)
  assert.ok(code.length > 0)
})
