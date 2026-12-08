import test from 'node:test'
import assert from 'node:assert/strict'
import { obfuscate } from '../src/index.js'
import vm from 'node:vm'

test('tampered constants, regex, opcode map, or capsule code are rejected by integrity check', () => {
  const src = 'var msg = "hello"; var re = /ab/i; result = [msg, re.test("AB")]'
  const out = obfuscate(src)

  // Normal execution works
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result[0], 'hello')
  assert.equal(ctx.result[1], true)

  // 1. Tamper with constant pool string entry
  const tamperedConst = out.code.replace(/"s"/, '"tampered"')
  assert.notEqual(tamperedConst, out.code)
  const ctxConst = vm.createContext({ result: 'initial' })
  new vm.Script(tamperedConst).runInContext(ctxConst)
  assert.equal(ctxConst.result, 'initial', 'tampered constant pool should abort execution')

  // 2. Tamper with encrypted opcode map (data.m)
  const tamperedMap = out.code.replace(/"m":"([A-Za-z0-9+/=]+)"/, (_, s) => {
    const flipped = (s[0] === 'A' ? 'B' : 'A') + s.slice(1)
    return `"m":"${flipped}"`
  })
  assert.notEqual(tamperedMap, out.code)
  const ctxMap = vm.createContext({ result: 'initial' })
  new vm.Script(tamperedMap).runInContext(ctxMap)
  assert.equal(ctxMap.result, 'initial', 'tampered opcode map should abort execution')

  // 3. Tamper with capsule action stream (p[0].c)
  const tamperedCode = out.code.replace(/"p":\[\{"c":"([A-Za-z0-9+/=]+)"/, (_, s) => {
    const flipped = (s[0] === 'A' ? 'B' : 'A') + s.slice(1)
    return `"p":[{"c":"${flipped}"`
  })
  assert.notEqual(tamperedCode, out.code)
  const ctxCode = vm.createContext({ result: 'initial' })
  new vm.Script(tamperedCode).runInContext(ctxCode)
  assert.equal(ctxCode.result, 'initial', 'tampered capsule code should abort execution')

  // 4. Tamper with regex constant entry
  const tamperedRegex = out.code.replace(/"r"/, '"x"')
  assert.notEqual(tamperedRegex, out.code)
  const ctxRegex = vm.createContext({ result: 'initial' })
  new vm.Script(tamperedRegex).runInContext(ctxRegex)
  assert.equal(ctxRegex.result, 'initial', 'tampered regex constant should abort execution')

  // 5. Integrity-Bound Key Derivation: even if check branch is patched out,
  // tampering with capsule bytecode corrupts DK and prevents correct execution
  const patchedBypass = out.code
    .replace(/if\([A-Za-z_$][\w$]*>>>0!==[A-Za-z_$][\w$]*\)return/, 'if(!1)return')
    .replace(/"p":\[\{"c":"([A-Za-z0-9+/=]+)"/, (_, s) => {
      const flipped = (s[0] === 'A' ? 'B' : 'A') + s.slice(1)
      return `"p":[{"c":"${flipped}"`
    })
  assert.notEqual(patchedBypass, out.code)
  const ctxBypass = vm.createContext({ result: 'initial' })
  try {
    new vm.Script(patchedBypass).runInContext(ctxBypass)
  } catch {
    // Corrupted DK causes runtime failure as expected
  }
  assert.notEqual(ctxBypass.result?.[0], 'hello', 'bypassed check with tampered code must not decrypt secrets')

  // 6. Self-Checksumming Runtime: modifying the runtime body (even without touching payload)
  // corrupts DK and prevents decryption even if check branch is bypassed
  const patchedRuntime = out.code
    .replace(/if\([A-Za-z_$][\w$]*>>>0!==[A-Za-z_$][\w$]*\)return/, 'if(!1)return')
    .replace('=[],', '=[1],')
  assert.notEqual(patchedRuntime, out.code)
  const ctxRt = vm.createContext({ result: 'initial' })
  try {
    new vm.Script(patchedRuntime).runInContext(ctxRt)
  } catch {
    // Corrupted DK causes runtime failure as expected
  }
  assert.notEqual(ctxRt.result?.[0], 'hello', 'tampered runtime body must not decrypt secrets')
})
