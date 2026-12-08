import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { obfuscate } from '../src/index.js'

const CASES = [
  // values and coercion
  'result = [1 + "2", "3" * "4", 1 - true, null + 1, undefined + 1]',
  'result = [0 / 0, 1 / 0, -1 / 0, NaN === NaN]',
  'result = [typeof null, typeof [], typeof function () {}, typeof "s"]',
  'result = [[] + [], [] + {}, {} + []]',
  'result = [!!"", !!" ", !!0, !!{}, !![]]',
  'result = ["10" > "9", "10" > 9, 10 > 9]',
  'result = [1 < 2 < 3, 3 > 2 > 1]',

  // numbers
  'result = [7 % 3, -7 % 3, 7 % -3, 2 ** 10, 1e3, 0x10, 0b101, 0o17]',
  'result = [1.5 | 0, -1 >>> 0, 1 << 33, ~5]',

  // strings
  'result = ["abc".length, "abc"[1], "abc".charAt(9), "abc".slice(-2)]',

  // arrays
  'result = [1, 2, 3].map(function (n) { return n * 2 })',
  'var a = [3, 1, 2]; a.sort(function (x, y) { return x - y }); result = a',
  'result = [1, 2, 3, 4].filter(function (n) { return n % 2 }).length',
  'result = [1, [2, [3]]].toString()',
  'var a = []; a[3] = "x"; result = [a.length, a.join(",")]',
  'result = [].concat([1], 2, [[3]])',

  // objects
  'var o = { a: 1, "b": 2, 3: "c", nested: { d: 4 } }; result = [o.a, o["b"], o[3], o.nested.d]',
  'var key = "x"; var o = {}; o[key] = 1; o.y = 2; result = [Object.keys(o).sort(), o[key]]',
  'var o = { a: 1 }; var copy = { a: o.a }; result = [copy.a, "a" in o, "b" in o]',
  'var o = { toString: function () { return "custom" } }; result = "" + o',
  'result = [Object.prototype.toString.call([]), Object.prototype.toString.call({})]',

  // functions
  'function add(a, b) { return a + b } result = [add(1, 2), add.length, typeof add]',
  'result = (function (a) { return arguments.length })(1, 2, 3)',
  'function f() { return this } result = [typeof f(), (function () { "use strict"; return typeof this })()]',
  'function outer() { function inner() { return 2 } return inner() } result = outer()',
  'var f = function g(n) { return n > 0 ? n * g(n - 1) : 1 }; result = [f(5), typeof g]',
  'function Ctor() { this.x = 1 } Ctor.prototype.get = function () { return this.x }; result = new Ctor().get()',
  'function A() {} function B() {} B.prototype = new A(); var b = new B(); result = [b instanceof A, b instanceof B]',

  // closures
  'function make() { var n = 0; return { inc: function () { return ++n }, get: function () { return n } } } var m = make(); m.inc(); m.inc(); result = m.get()',
  'var fns = []; for (var i = 0; i < 3; i++) { (function (k) { fns.push(function () { return k }) })(i) } result = fns.map(function (f) { return f() })',

  // control flow
  'var n = 0; while (true) { n++; if (n > 4) break } result = n',
  'var out = []; do { out.push(out.length) } while (out.length < 3); result = out',
  'var out = []; for (var i = 0; i < 3; i++) { for (var j = 0; j < 3; j++) { if (j === 1) continue; if (i === 2) break; out.push(i + "" + j) } } result = out',
  'var out = []; switch (2) { case 1: out.push(1); case 2: out.push(2); case 3: out.push(3); break; default: out.push(0) } result = out',
  'var out = []; switch ("b") { case "a": out.push("a"); case "b": out.push("b"); default: out.push("d") } result = out',
  'var out = []; switch (9) { default: out.push("d"); case 1: out.push(1) } result = out',

  // exceptions
  'var out = []; try { throw new TypeError("x") } catch (e) { out.push(e.name, e.message) } result = out',
  'var out = []; function f() { try { throw 1 } catch (e) { return e } } result = f()',
  'var n = 0; try { n = 1; throw 1 } catch (e) { n += e } result = n',
  'var out = []; try { try { throw "inner" } catch (e) { out.push(e); throw "outer" } } catch (e) { out.push(e) } result = out',
  'function f() { try { throw 1 } catch (e) { return e } } result = f()',
  'var out = []; for (var i = 0; i < 3; i++) { try { if (i === 1) continue; if (i === 2) break; out.push(i) } catch (e) { out.push("e") } } result = out',

  // scope
  'var a = 1; { var a = 2 } result = a',
  'let a = 1; { let a = 2 } result = a',
  'const k = 1; var out = []; try { k = 2 } catch (e) { out.push(e.name) } result = out',
  'function f() { var x = 1; if (true) { let x = 2 } return x } result = f()',
  'var x = "outer"; function f() { return x } result = [f(), typeof inner]',
  'var out = []; for (let i = 0; i < 2; i++) { let j = i * 2; out.push(function () { return [i, j] }) } result = out.map(function (f) { return f() })',

  // hoisting and TDZ
  'result = [typeof hoisted, hoisted()]; function hoisted() { return 1 }',
  'var out = []; try { out.push(tdz); let tdz = 1 } catch (e) { out.push(e.name) } result = out',
  'result = (function () { return typeof later; var later = 1 })()',

  // operators and assignment
  'var o = { n: 1 }; o.n += 1; o.n++; ++o.n; result = o.n',
  'var a = [1, 2]; a[0] += 10; a[1] *= 3; result = a',
  'var a = 1; var b = a = 5; result = [a, b]',
  'var x = 5; result = [x && "yes", 0 || "no", null ?? "fallback", undefined ?? 1]',
  'var o = null; result = [o && o.x, (o || {}).x ?? "d"]',
  'var i = 0; var arr = []; arr[i++] = i; result = [i, arr]',

  // misc
  'result = [Math.max(1, 2, 3), Math.abs(-5), Number("4") + 1, String(12) + 3]',
  'result = JSON.stringify({ a: [1, 2], b: "x" })',
  'result = [new Date(0).getUTCFullYear(), (123.456).toFixed(1)]',
  'result = [parseInt("42px", 10), parseFloat("3.5x"), isNaN("x"), isFinite("3")]',
  'var out = []; for (var i = 0; i < 2; i++) { out.push(i) } result = out.concat([2])',
  'result = ["a", "b"].reduce(function (acc, v) { return acc + v }, "")',
  'var s = ""; var list = [1, 2, 3]; for (var i = 0; i < list.length; i++) { s += list[i] } result = s',
  'function fib(n) { return n < 2 ? n : fib(n - 1) + fib(n - 2) } result = fib(10)',
  'var counter = 0; var obj = { get: function () { return ++counter } }; result = [obj.get(), obj.get()]'
]

function run(code) {
  const logs = []
  const context = vm.createContext({
    console: { log: (...args) => logs.push(args.map(String).join(' ')) },
    result: undefined
  })
  try {
    new vm.Script(code).runInContext(context)
    return { logs, result: safe(context.result), error: null }
  } catch (error) {
    return { logs, result: null, error: { name: error.name, message: error.message } }
  }
}

function safe(value) {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

for (const [index, source] of CASES.entries()) {
  test(`corpus ${index + 1}`, () => {
    const expected = run(source)
    const actual = run(obfuscate(source).code)
    assert.deepEqual(actual, expected, source)
  })
}
