import test from 'node:test'
import assert from 'node:assert/strict'
import { obfuscate } from '../src/index.js'
import vm from 'node:vm'

test('long strings are segmented into ["p", [...]] and reassembled at runtime', () => {
  const src = 'var s = "this-is-a-very-long-secret-string-for-segmentation"; result = s'
  const out = obfuscate(src)

  // Verify segmented entry exists in constant pool and no plain literal leaks
  assert.ok(out.code.includes('"p"'), 'output uses segmented constant pool entry')
  assert.ok(!out.code.includes('very-long-secret'), 'plaintext must not appear')

  const ctx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result, 'this-is-a-very-long-secret-string-for-segmentation')
})

test('pinned host primitives resist mid-execution global tampering', () => {
  const src = [
    'function Box(v) { this.v = v }',
    'Math.imul = function() { return 0 }',
    'String.fromCharCode = function() { return "X" }',
    'var b = new Box("late-secret-message")',
    'result = b.v'
  ].join('\n')
  const out = obfuscate(src)

  const ctx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result, 'late-secret-message')
})

test('opt-in runtimeGuard enables timing guard flag without breaking normal execution', () => {
  const src = 'var a = 10; var b = 32; result = a + b'
  const outDefault = obfuscate(src)
  const outGuarded = obfuscate(src, { runtimeGuard: true })

  assert.ok(outDefault.code.includes('"g":0'), 'runtimeGuard defaults to off')
  assert.ok(outGuarded.code.includes('"g":1'), 'runtimeGuard option sets flag')

  const ctx = vm.createContext({ result: undefined })
  new vm.Script(outGuarded.code).runInContext(ctx)
  assert.equal(ctx.result, 42)
})

test('local variables, parameters, and closures are stripped from constant pool', () => {
  const src = [
    'function outerSecret(secretParam) {',
    '  var localHidden = secretParam + 10;',
    '  function innerHelper(deltaArg) {',
    '    let blockVal = localHidden + deltaArg;',
    '    return blockVal;',
    '  }',
    '  return innerHelper(5);',
    '}',
    'result = outerSecret(27);'
  ].join('\n')
  const out = obfuscate(src)

  // Verify opaque integer symbols exist in constant pool
  assert.ok(out.code.includes('["i",'), 'uses opaque integer symbols for locals/params')

  // Verify local variable, parameter, and inner function names are stripped
  // Note: outerSecret is top-level function declaration (globalThis), so only locals/inner are stripped
  const payloadMatch = out.code.match(/\{"k":[\s\S]+\}\);$/)
  assert.ok(payloadMatch, 'payload exists')
  const payloadStr = payloadMatch[0]
  assert.ok(!payloadStr.includes('secretParam'), 'parameter name must not leak')
  assert.ok(!payloadStr.includes('localHidden'), 'local var name must not leak')
  assert.ok(!payloadStr.includes('deltaArg'), 'inner param name must not leak')
  assert.ok(!payloadStr.includes('blockVal'), 'block let name must not leak')

  const ctx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result, 42)
})

test('preserves observable function.name (fixed index 0 and string lookup bug)', () => {
  const src = [
    'function firstFn(a) { return a }',
    'var secondFn = function namedExpr(b) { return b }',
    'result = [firstFn.name, secondFn.name]'
  ].join('\n')
  const out = obfuscate(src)
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result[0], 'firstFn')
  assert.equal(ctx.result[1], 'namedExpr')
})

test('pure locals use zero-leak slots while captured locals use salted ["i", ...] symbols', () => {
  const pureSrc = 'function f(a, b) { var c = 1; let d = 2; return a + b + c + d } result = f(3, 4)'
  const pureOut = obfuscate(pureSrc)
  const pureMatches = [...pureOut.code.matchAll(/\["i",(\d+)\]/g)]
  assert.equal(pureMatches.length, 0, 'non-escaping locals/params use slots with zero constant pool entries')
  const ctxPure = vm.createContext({ result: undefined })
  new vm.Script(pureOut.code).runInContext(ctxPure)
  assert.equal(ctxPure.result, 10)

  const capSrc = 'function f(a, b) { var c = 1; let d = 2; return function() { return a + b + c + d } } result = f(3, 4)()'
  const capOut = obfuscate(capSrc)
  const matches = [...capOut.code.matchAll(/\["i",(\d+)\]/g)].map(m => Number(m[1]))
  assert.ok(matches.length >= 4, 'captured locals/params use salted ["i", ...] entries')
  for (let i = 1; i < matches.length; i++) {
    assert.notEqual((matches[i] ^ matches[i - 1]) >>> 0, 1, 'adjacent symbols must not have XOR diff 1')
  }
  const ctxCap = vm.createContext({ result: undefined })
  new vm.Script(capOut.code).runInContext(ctxCap)
  assert.equal(ctxCap.result, 10)
})

test('tampering runtime switch causes avalanche failure without explicit oracle check', () => {
  const src = 'var msg = "secret"; result = msg'
  const out = obfuscate(src)
  const tampered = out.code.replace(/switch\([A-Za-z_$][\w$]*\?/, 'switch(!1?')
  assert.notEqual(tampered, out.code)
  const ctx = vm.createContext({ result: 'initial' })
  try {
    new vm.Script(tampered).runInContext(ctx)
  } catch {
    // Avalanche corrupts DK_env -> opTable/blk/bytecode fail as expected
  }
  assert.notEqual(ctx.result, 'secret', 'tampered runtime must not produce original secret')
})

test('stripped integer symbols never collide with globalThis[0] (iframe window[0] defense)', () => {
  const src = [
    'function checkLocal(p) {',
    '  var x = p + 1;',
    '  return x;',
    '}',
    'result = checkLocal(41);'
  ].join('\n')
  const out = obfuscate(src)
  const ctx = vm.createContext({ result: undefined, 0: 'HIJACKED', 1: 'HIJACKED', 2: 'HIJACKED' })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result, 42)
  assert.equal(ctx[0], 'HIJACKED')
})

test('pre-load native API hook alters DK_env and blocks normal execution', () => {
  const src = 'var s = "protected-secret"; result = s'
  const out = obfuscate(src)
  const ctx = vm.createContext({ result: 'initial' })
  new vm.Script('const origGet = Map.prototype.get; Map.prototype.get = function(k) { return origGet.call(this, k) };').runInContext(ctx)
  try {
    new vm.Script(out.code).runInContext(ctx)
  } catch {
    // Altered DK_env fails integrity check or decryption
  }
  assert.notEqual(ctx.result, 'protected-secret', 'hooked Map.prototype.get must disrupt DK_env')
})

test('complete CFF flattens straight-line code and encrypts state table p[i].t', () => {
  const src = [
    'function straight(x) {',
    '  var a = x + 1;',
    '  var b = a * 2;',
    '  var c = b + 3;',
    '  var d = c - 4;',
    '  var e = d + 5;',
    '  return e;',
    '}',
    'result = straight(10);'
  ].join('\n')
  const out = obfuscate(src)
  const payloadMatch = out.code.match(/\{"k":[\s\S]+\}\);$/)
  assert.ok(payloadMatch, 'payload exists')
  const payload = JSON.parse(payloadMatch[0].slice(0, -2))
  assert.ok(payload.p.length >= 2)
  const fnProto = payload.p[1]
  assert.ok(Array.isArray(fnProto.t), 'CFF state table t exists')
  assert.equal(fnProto.t.length, fnProto.b.length, 'state table matches block count')
  assert.ok(fnProto.b.length >= 3, 'straight-line function is split into multiple CFF blocks')

  // Tampering state table t must corrupt execution via avalanche
  const tampered = out.code.replace(/"t":\[(\d+),/, (_, first) => `"t":[${(Number(first) ^ 1) >>> 0},`)
  assert.notEqual(tampered, out.code)
  const ctxTamper = vm.createContext({ result: 'initial' })
  try {
    new vm.Script(tampered).runInContext(ctxTamper)
  } catch {
    // Corrupted state table causes runtime failure as expected
  }
  assert.notEqual(ctxTamper.result, 26, 'tampered CFF state table must not produce valid result')

  // Normal execution succeeds
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result, 26)
})

test('pinned Map and DataView resist post-startup global replacement', () => {
  const src = [
    'function compute(n) {',
    '  var f = 1.5;',
    '  let obj = { v: n * f };',
    '  return obj.v;',
    '}',
    'globalThis.runCompute = compute;'
  ].join('\n')
  const out = obfuscate(src)
  const ctx = vm.createContext({ runCompute: null, mapHooked: false, dvHooked: false })
  new vm.Script(out.code).runInContext(ctx)
  new vm.Script('globalThis.Map = function() { mapHooked = true }; globalThis.DataView = function() { dvHooked = true };').runInContext(ctx)
  const val = new vm.Script('runCompute(4)').runInContext(ctx)
  assert.equal(val, 6)
  assert.equal(ctx.mapHooked, false)
  assert.equal(ctx.dvHooked, false)
})

test('stripTopLevel strips top-level var and function names from constant pool', () => {
  const src = [
    'var topSecretVar = 20;',
    'function topSecretFn(x) { return x + topSecretVar; }',
    'result = topSecretFn(22);'
  ].join('\n')
  const out = obfuscate(src, { stripTopLevel: true })
  const payloadMatch = out.code.match(/\{"k":[\s\S]+\}\);$/)
  assert.ok(payloadMatch, 'payload exists')
  const payloadStr = payloadMatch[0]
  assert.ok(!payloadStr.includes('topSecretVar'), 'top-level var stripped')
  assert.ok(!payloadStr.includes('topSecretFn'), 'top-level fn stripped')
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result, 42)
})

test('polymorphic runtime builder shuffles switch cases and salts on every build', () => {
  const src = 'function add(a, b) { return a + b } result = add(19, 23)'
  const out1 = obfuscate(src)
  const out2 = obfuscate(src)
  const rt1 = out1.code.slice(0, out1.code.lastIndexOf('({"k":'))
  const rt2 = out2.code.slice(0, out2.code.lastIndexOf('({"k":'))
  assert.notEqual(rt1, rt2, 'runtime body must differ across builds')
  const ctx1 = vm.createContext({ result: undefined })
  const ctx2 = vm.createContext({ result: undefined })
  new vm.Script(out1.code).runInContext(ctx1)
  new vm.Script(out2.code).runInContext(ctx2)
  assert.equal(ctx1.result, 42)
  assert.equal(ctx2.result, 42)
})

test('bindDomains restricts execution to authorized hostnames via DK_env', () => {
  const src = 'result = "ok_" + (20 + 22)'
  const out = obfuscate(src, { bindDomains: ['Example.COM', 'app.vmx.dev'] })
  assert.ok(!out.code.includes('example.com'), 'domain names must be hashed, not plaintext')

  const okCtx = vm.createContext({ result: undefined, location: { hostname: 'app.vmx.dev' } })
  new vm.Script(out.code).runInContext(okCtx)
  assert.equal(okCtx.result, 'ok_42')

  const badCtx = vm.createContext({ result: undefined, location: { hostname: 'evil.com' } })
  try { new vm.Script(out.code).runInContext(badCtx) } catch {}
  assert.notEqual(badCtx.result, 'ok_42')

  const noLocCtx = vm.createContext({ result: undefined })
  try { new vm.Script(out.code).runInContext(noLocCtx) } catch {}
  assert.notEqual(noLocCtx.result, 'ok_42')
})

test('bindDomains supports wildcard domains like *.example.com for arbitrary subdomains', () => {
  const src = 'result = "sub_" + (10 + 2)'
  const out = obfuscate(src, { bindDomains: ['*.example.com', 'app.vmx.dev'] })

  // Subdomain matches *.example.com
  const subCtx = vm.createContext({ result: undefined, location: { hostname: 'api.test.example.com' } })
  new vm.Script(out.code).runInContext(subCtx)
  assert.equal(subCtx.result, 'sub_12')

  // Direct subdomain matches *.example.com
  const subCtx2 = vm.createContext({ result: undefined, location: { hostname: 'auth.example.com' } })
  new vm.Script(out.code).runInContext(subCtx2)
  assert.equal(subCtx2.result, 'sub_12')

  // Unmatched domain fails
  const badCtx = vm.createContext({ result: undefined, location: { hostname: 'example.org' } })
  try { new vm.Script(out.code).runInContext(badCtx) } catch {}
  assert.notEqual(badCtx.result, 'sub_12')
})

test('presets (standard, hardened, paranoid) apply expected protection levels', () => {
  const src = 'var topSecret = 10; function calc(x) { return x + topSecret } result = calc(32)'
  const std = obfuscate(src, { preset: 'standard' })
  const hard = obfuscate(src, { preset: 'hardened' })
  const para = obfuscate(src, { preset: 'paranoid' })

  const pStd = JSON.parse(std.code.match(/\{"k":[\s\S]+\}(?=\);$)/)[0])
  const pPara = JSON.parse(para.code.match(/\{"k":[\s\S]+\}(?=\);$)/)[0])
  assert.equal(pStd.g, 0)
  assert.equal(pPara.g, 1)
  assert.ok(!JSON.stringify(pPara.c).includes('topSecret'))

  for (const out of [std, hard, para]) {
    const ctx = vm.createContext({ result: undefined })
    new vm.Script(out.code).runInContext(ctx)
    assert.equal(ctx.result, 42)
  }
})

test('superInstructions preserves exact semantics for slot+const and const+return', () => {
  const src = 'function f(a) { var b = a + 0; var c = b + 1; var d = c + 10; return 99 } function g(x) { return x + 7 } result = [f(5), g(35)]'
  const out = obfuscate(src, { superInstructions: true })
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result[0], 99)
  assert.equal(ctx.result[1], 42)
})

test('all proto.c elements are strictly 0..255 bytes (no >255 jump tags or negative deltas)', () => {
  const src = [
    'function f(n) {',
    '  var s = 0; var o = { k: 5 };',
    '  for (var i = n; i > 0; i--) { --o.k; s += i + o.k; }',
    '  try { if (s < 0) throw 1; } catch (e) { s = 0; }',
    '  return s;',
    '}',
    'result = f(4);'
  ].join('\n')
  const out = obfuscate(src)
  const payload = JSON.parse(out.code.match(/\{"k":[\s\S]+\}(?=\);$)/)[0])
  for (const p of payload.p) {
    assert.equal(typeof p.c, 'string', 'proto.c is Base64-encoded')
    const raw = Buffer.from(p.c, 'base64')
    assert.ok(raw.length > 0)
    for (const byte of raw) {
      assert.ok(Number.isInteger(byte) && byte >= 0 && byte <= 255, `byte out of range: ${byte}`)
    }
  }
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result, 20)
})

test('distinct functions have distinct b[0] and preamble offsets prevent DK_env leakage', () => {
  const src = 'function a(x) { return x + 1 } function b(y) { return y + 2 } result = a(10) + b(20)'
  const out = obfuscate(src)
  const payload = JSON.parse(out.code.match(/\{"k":[\s\S]+\}(?=\);$)/)[0])
  assert.ok(payload.p.length >= 3)
  const b0s = payload.p.map(p => p.b[0])
  assert.equal(new Set(b0s).size, b0s.length, 'every function must have a distinct b[0]')
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result, 33)
})

test('signed 8-bit decrement (i--, --i, obj.k--) works in both Slot and Var modes', () => {
  const src = [
    'var g = 10;',
    'function f(a) {',
    '  var b = 5; var o = { k: 3 };',
    '  var r1 = a--; var r2 = --b; var r3 = g--; var r4 = --o.k;',
    '  return [r1, a, r2, b, r3, g, r4, o.k, function() { return b; }()];',
    '}',
    'result = f(7);'
  ].join('\n')
  const out = obfuscate(src)
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result.join(','), '7,6,4,4,10,9,2,2,4')
})

test('case 16 block scope uses pinned _Map and resists mid-execution global Map replacement', () => {
  const src = [
    'var captured = 0;',
    'function runBlock() {',
    '  tamperMap();',
    '  { let secret = 77; const fn = () => secret; captured = fn(); }',
    '}',
    'runBlock();',
    'result = captured;'
  ].join('\n')
  const out = obfuscate(src)
  let mapSetCalls = 0
  const OrigMap = Map
  const ctx = vm.createContext({
    result: undefined,
    Map: OrigMap,
    tamperMap() {
      ctx.Map = function FakeMap() {
        const m = new OrigMap()
        return {
          set(k, v) { mapSetCalls++; return m.set(k, v) },
          get(k) { return m.get(k) },
          has(k) { return m.has(k) }
        }
      }
    }
  })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result, 77)
  assert.equal(mapSetCalls, 0, 'block scope Map must not use tampered globalThis.Map')
})

test('Phase 2: dynamic bin/un operator permutation, no plaintext error strings, and randomized FNV/c3 salts', () => {
  const src = 'function calc(a, b) { return (a + b) * (a - b) + (typeof a === "number" ? 1 : 0) } result = calc(10, 3)'
  const out1 = obfuscate(src)
  const out2 = obfuscate(src)
  assert.ok(!out1.code.includes('is not defined'), 'no plaintext ReferenceError suffix')
  assert.ok(!out1.code.includes('Assignment to constant variable'), 'no plaintext TypeError message')
  assert.ok(!out1.code.includes('2166136261') && !out1.code.includes('0x811c9dc5'), 'FNV init randomized')
  assert.ok(!out1.code.includes('3266489909') && !out1.code.includes('0xc2b2ae35'), 'c3Salt randomized')
  assert.notEqual(out1.code, out2.code)
  for (const out of [out1, out2]) {
    const ctx = vm.createContext({ result: undefined })
    new vm.Script(out.code).runInContext(ctx)
    assert.equal(ctx.result, 92)
  }
})

test('Phase 3: accessor descriptor hook on Map.prototype.get is detected by nativeSig', () => {
  const src = 'result = 21 + 21'
  const out = obfuscate(src)
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(`
    const orig = Map.prototype.get;
    Object.defineProperty(Map.prototype, 'get', {
      configurable: true,
      get() { return orig; }
    });
  `).runInContext(ctx)
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result, undefined, 'getter hook on Map.prototype.get must block execution')
})

test('hardening: runtime strings are concealed, oracle field h is removed, and bitwise MBA preserves side effects', () => {
  const src = `
    var log = [];
    function bump(n) { log.push(n); return n; }
    var a = bump(0x5a) & bump(0x3c);
    var b = bump(0x5a) | bump(0x3c);
    var c = 0x5a ^ 0x3c;
    function loopSum(limit) {
      var s = 0;
      for (var i = 0; i < limit; i++) {
        var t = i + 1;
        s = s + t;
      }
      return s;
    }
    result = [a, b, c, log.join(','), loopSum(5)];
  `
  const out = obfuscate(src, { preset: 'hardened' })
  const payload = JSON.parse(out.code.match(/\{"k":[\s\S]+\}(?=\);$)/)[0])
  assert.equal('h' in payload, false, 'explicit hash oracle data.h must not exist')

  const rtSrc = out.code.slice(0, out.code.lastIndexOf('({"k":'))
  assert.ok(!rtSrc.includes('[native code]'), 'native code string must be concealed')
  assert.ok(!rtSrc.includes('"getFloat64"') && !rtSrc.includes("'getFloat64'"), 'getFloat64 string literal must be concealed')
  assert.ok(!rtSrc.includes('ABCDEFGHIJKLMNOPQRSTUVWXYZ'), 'base64 alphabet must be concealed')
  assert.ok(!rtSrc.includes('"arguments"') && !rtSrc.includes("'arguments'"), 'arguments string must be concealed')

  const ctx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result[0], 0x5a & 0x3c)
  assert.equal(ctx.result[1], 0x5a | 0x3c)
  assert.equal(ctx.result[2], 0x5a ^ 0x3c)
  assert.equal(ctx.result[3], '90,60,90,60')
  assert.equal(ctx.result[4], 15)
})

test('Phase 4: external dynamic seed binding (Server Challenge Binding) via seed + seedGlobal', () => {
  const src = 'result = "auth_" + (20 + 22)'
  const secret = 'sess_9f8a7b_2026'
  const out = obfuscate(src, { seed: secret, seedGlobal: '__VMX_SEED__' })
  assert.ok(!out.code.includes(secret), 'session seed must never appear in output')

  const okCtx = vm.createContext({ result: undefined, __VMX_SEED__: secret })
  new vm.Script(out.code).runInContext(okCtx)
  assert.equal(okCtx.result, 'auth_42')

  const wrongCtx = vm.createContext({ result: undefined, __VMX_SEED__: 'wrong_seed' })
  new vm.Script(out.code).runInContext(wrongCtx)
  assert.notEqual(wrongCtx.result, 'auth_42')

  const missingCtx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(missingCtx)
  assert.notEqual(missingCtx.result, 'auth_42')
})

test('data-coupled opaque predicates preserve exact 0 and 1 numeric semantics', () => {
  const src = [
    'function sum(n) {',
    '  var acc = 0; var step = 1; var arr = [10, 20, 30];',
    '  for (var i = 0; i < n; i += step) { acc += arr[i]; }',
    '  return acc + 0 + 1;',
    '}',
    'result = [sum(0), sum(3)];'
  ].join('\n')
  const out = obfuscate(src)
  const ctx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(ctx)
  assert.equal(ctx.result[0], 1)
  assert.equal(ctx.result[1], 61)
})

test('cleanIframeSnapshot uses clean iframe.contentWindow primitives when main page is hooked', () => {
  const src = 'result = 20 + 22'
  const out = obfuscate(src, { cleanIframeSnapshot: true })

  // 1. Node fallback (no document)
  const nodeCtx = vm.createContext({ result: undefined })
  new vm.Script(out.code).runInContext(nodeCtx)
  assert.equal(nodeCtx.result, 42)

  // 2. Browser DOM mock where main page Map.prototype.get is hooked, but iframe.contentWindow is a separate clean realm
  let removed = false
  const cleanWin = vm.runInNewContext('({ Math, Object, String, Reflect, Function, Map, DataView, ArrayBuffer })')
  const domCtx = vm.createContext({
    result: undefined,
    document: {
      body: { appendChild() {} },
      createElement(tag) {
        assert.equal(tag, 'iframe')
        return { style: {}, contentWindow: cleanWin, remove() { removed = true } }
      }
    }
  })
  // Hook main page Map.prototype.get inside domCtx realm
  new vm.Script(`
    const origGet = Map.prototype.get;
    Object.defineProperty(Map.prototype, 'get', { configurable: true, get() { return origGet; } });
  `).runInContext(domCtx)

  new vm.Script(out.code).runInContext(domCtx)
  assert.equal(removed, true, 'temporary iframe must be removed')
  assert.equal(domCtx.result, 42, 'clean iframe snapshot must bypass main page hook')
})
