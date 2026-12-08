import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { desugarSyntax, protectProgram } from '../src/lower.js'
import { obfuscate } from '../src/index.js'

test('desugarSyntax lowers array spread into Array.from', () => {
  const code = 'var arr = [...[1, 2, 3]]; result = arr.length'
  const desugared = desugarSyntax(code)
  assert.ok(desugared.includes('Array.from'))
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(desugared).runInContext(ctx)
  assert.equal(ctx.result, 3)
})

test('desugarSyntax lowers for..of loops into indexed loops', () => {
  const code = `
    var total = 0
    var items = [10, 20, 30]
    for (const item of items) {
      total += item
    }
    result = total
  `
  const desugared = desugarSyntax(code)
  assert.ok(!desugared.includes('for (const item of'))
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(desugared).runInContext(ctx)
  assert.equal(ctx.result, 60)
})

test('desugarSyntax lowers for..in loops into Object.keys loops', () => {
  const code = `
    var obj = { a: 1, b: 2 }
    var keys = []
    for (var k in obj) {
      keys.push(k)
    }
    result = JSON.stringify(keys)
  `
  const desugared = desugarSyntax(code)
  assert.ok(desugared.includes('Object.keys'))
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(desugared).runInContext(ctx)
  assert.equal(ctx.result, JSON.stringify(['a', 'b']))
})

test('desugarSyntax lowers default function parameters', () => {
  const code = `
    function calc(a, b = 10, c = 20) {
      return a + b + c
    }
    result = JSON.stringify([calc(1), calc(1, 2), calc(1, 2, 3)])
  `
  const desugared = desugarSyntax(code)
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(desugared).runInContext(ctx)
  assert.equal(ctx.result, JSON.stringify([31, 23, 6]))
})

test('protectProgram protects whole program when fully supported', () => {
  const code = 'function multiply(a, b) { return a * b } result = multiply(6, 7)'
  const res = protectProgram(code, { preset: 'hardened' })
  assert.equal(res.ok, true)
  assert.equal(res.mode, 'full')
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(res.code).runInContext(ctx)
  assert.equal(ctx.result, 42)
})

test('protectProgram falls back to partial function virtualization for async programs', () => {
  const code = `
    async function loadData() {
      return 100
    }
    function computeSync(x) {
      var arr = [...[x, 20]]
      var sum = 0
      for (const val of arr) sum += val
      return sum
    }
    var promise = loadData()
    var syncResult = computeSync(5)
  `
  const res = protectProgram(code, { preset: 'hardened' })
  assert.equal(res.ok, true)
  assert.equal(res.mode, 'partial')
  assert.ok(res.code.includes('async function loadData'))
  assert.ok(res.stats.functionsProtected >= 1)

  const ctx = vm.createContext({ syncResult: undefined, promise: undefined, Promise })
  new vm.Script(res.code).runInContext(ctx)
  assert.equal(ctx.syncResult, 25)
  assert.ok(ctx.promise && typeof ctx.promise.then === 'function')
})

test('protectProgram partial mode bridges outer const/let bindings and ignores shadowed global DOM ids', () => {
  const code = `
    const protectedRanges = []
    let outlineSnapshot = null
    async function fetchOutline() { return 'ok' }
    function addRange(s, e) {
      protectedRanges.push({ startLine: s, endLine: e })
      outlineSnapshot = 'L' + s + '-' + e
    }
    function serializeRanges() {
      if (protectedRanges.length === 0) return null
      return protectedRanges.map(r => r.startLine + '-' + r.endLine).join(',')
    }
    function getSnapshotType() {
      return typeof outlineSnapshot + ':' + outlineSnapshot
    }
  `
  const res = protectProgram(code, { preset: 'hardened' })
  assert.equal(res.ok, true)
  assert.equal(res.mode, 'partial')

  // Simulate browser <div id="protectedRanges"> exposed on globalThis
  const ctx = vm.createContext({
    protectedRanges: { tagName: 'DIV' },
    Promise
  })
  new vm.Script(res.code).runInContext(ctx)
  assert.equal(ctx.serializeRanges(), null)
  assert.equal(ctx.getSnapshotType(), 'object:null')
  ctx.addRange(10, 20)
  assert.equal(ctx.serializeRanges(), '10-20')
  assert.equal(ctx.getSnapshotType(), 'string:L10-20')
})

test('obfuscate and protectProgram output single-line, mangled, and without runtime plaintext', () => {
  const full = obfuscate('const secret = "top_secret_val"; globalThis.out = secret;', { preset: 'hardened' }).code
  assert.equal(full.includes('\n'), false, 'full output must be single-line')
  assert.equal(full.includes('\r'), false, 'full output must not contain CR')
  assert.equal(full.includes('top_secret_val'), false)
  assert.equal(full.includes('Host Primitive Pinning'), false)
  assert.equal(full.includes('[native code]'), false)
  assert.equal(full.includes('|vmx'), false)

  const partial = protectProgram('async function a() { return 1 }\nfunction b(x) { return x + "abc_xyz" }', { preset: 'hardened' }).code
  assert.equal(partial.includes('\n'), false, 'partial output must be single-line')
  assert.equal(partial.includes('abc_xyz'), false)
  assert.equal(partial.includes('[native code]'), false)
  assert.equal(partial.includes('|vmx'), false)
})
