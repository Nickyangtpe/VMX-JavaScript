import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { obfuscate } from '../src/index.js'

function run(code) {
  const logs = []
  const context = vm.createContext({
    console: { log: (...args) => logs.push(args) },
    result: undefined
  })
  try {
    new vm.Script(code).runInContext(context)
  } catch (error) {
    return { logs, error: { name: error.name, message: error.message } }
  }
  return { logs, result: context.result }
}

function same(source) {
  const expected = run(source)
  const actual = run(obfuscate(source).code)
  const snap = value => ({ logs: JSON.stringify(value.logs), result: JSON.stringify(value.result), error: value.error })
  assert.deepEqual(snap(actual), snap(expected), source)
}

test('let, const and block scope', () => {
  same(`
    let x = 1
    let inner
    { let x = 2; inner = x }
    result = [x, inner]
  `)
})

test('temporal dead zone and const assignment', () => {
  same(`
    let first = ''
    try { x; let x = 1 } catch (error) { first = error.name }
    const fixed = 1
    let second = ''
    try { fixed = 2 } catch (error) { second = error.name }
    result = [first, second]
  `)
})

test('loop closures use per-iteration let bindings', () => {
  same(`
    var fns = []
    for (let i = 0; i < 3; i++) fns.push(function () { return i })
    result = fns.map(function (fn) { return fn() })
  `)
})

test('var loop closures share one binding', () => {
  same(`
    var fns = []
    for (var i = 0; i < 3; i++) fns.push(function () { return i })
    result = fns.map(function (fn) { return fn() })
  `)
})

test('do while and for without clauses', () => {
  same(`
    var n = 0
    do { n++ } while (n < 3)
    var m = 0
    for (;;) { m++; if (m === 2) break }
    result = [n, m]
  `)
})

test('switch default in the middle and fallthrough', () => {
  same(`
    function pick(value) {
      switch (value) {
        case 1: return 'a'
        default: return 'd'
        case 2: return 'b'
      }
    }
    function fall(value) {
      var out = []
      switch (value) {
        case 1: out.push(1)
        case 2: out.push(2); break
        case 3: out.push(3)
      }
      return out
    }
    result = [pick(1), pick(2), pick(3), fall(1), fall(3)]
  `)
})

test('logical, nullish and conditional operators', () => {
  same('result = [0 || 2, 1 && 3, null ?? 4, 0 ?? 4, true ? 1 : 2, "" || "x"]')
})

test('compound assignment and update operators', () => {
  same(`
    var a = 1
    a += 2
    var b = a++
    var c = ++a
    var o = { n: 10 }
    o.n *= 2
    var d = o.n--
    result = [a, b, c, o.n, d]
  `)
})

test('arrow functions keep lexical this and have no prototype / cannot be newed', () => {
  same(`
    var object = {
      value: 7,
      read: function () { var get = () => this.value; return get() }
    }
    var arrow = () => 42
    var arrowProto = typeof arrow.prototype
    var threwOnNew = false
    try { new arrow() } catch (e) { threwOnNew = e instanceof TypeError }
    result = [object.read(), arrowProto, threwOnNew]
  `)
})

test('constructors and prototypes', () => {
  same(`
    function Point(x, y) { this.x = x; this.y = y }
    Point.prototype.sum = function () { return this.x + this.y }
    var point = new Point(2, 5)
    result = [point.sum(), point instanceof Point]
  `)
})

test('typeof on undeclared names', () => {
  same('result = [typeof missing, typeof undefined, typeof result]')
})

test('delete, in and sequence expressions', () => {
  same(`
    var object = { a: 1 }
    var removed = delete object.a
    result = [removed, 'a' in object, (1, 2, 3)]
  `)
})

test('template literals and regular expressions', () => {
  same(`
    var n = 2
    var text = \`value=\${n + 1}\`
    result = [text, /ab+/i.test('ABBB'), 'a-b-c'.split('-').length]
  `)
})

test('continue and break inside try blocks', () => {
  same(`
    var out = []
    for (var i = 0; i < 5; i++) {
      try {
        if (i === 1) continue
        if (i === 3) break
        out.push(i)
      } catch (error) { out.push('err') }
    }
    result = out
  `)
})

test('function hoisting and named function expressions', () => {
  same(`
    result = first()
    function first() { return 1 }
    var fact = function f(n) { return n <= 1 ? 1 : n * f(n - 1) }
    result = [result, fact(4)]
  `)
})

test('sloppy and strict this binding', () => {
  same(`
    function sloppy() { return this === globalThis }
    function strict() { 'use strict'; return this }
    result = [sloppy(), strict() === undefined]
  `)
})

test('native runtime errors are catchable', () => {
  same(`
    var name = ''
    try { null.value } catch (error) { name = error.name }
    result = name
  `)
})

test('string literals do not appear in output', () => {
  const { code } = obfuscate('var token = "secret-token-value"; result = token')
  assert.ok(!code.includes('secret-token-value'))
})
