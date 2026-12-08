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

test('arithmetic and top-level variables', () => {
  same('var a = 1; var b = 2; result = a + b * 3')
})

test('functions and closures', () => {
  same(`
    function counter(start) {
      var value = start
      return function () { value += 1; return value }
    }
    var next = counter(4)
    result = [next(), next(), next()]
  `)
})

test('control flow', () => {
  same(`
    var out = []
    for (var i = 0; i < 5; i++) {
      if (i === 2) continue
      if (i === 4) break
      out.push(i)
    }
    var n = 0
    while (n < 3) { out.push('w' + n); n++ }
    switch (n) {
      case 3: out.push('three'); break
      default: out.push('other')
    }
    result = out
  `)
})

test('methods and this', () => {
  same(`
    var object = {
      value: 10,
      add: function (n) { this.value += n; return this.value }
    }
    result = [object.add(5), object.value]
  `)
})

test('try and catch', () => {
  same(`
    var message = ''
    try { throw new Error('boom') } catch (error) { message = error.message }
    result = message
  `)
})

test('arrays, objects and strings', () => {
  same(`
    var list = [3, 1, 2]
    list.sort()
    result = { joined: list.join('-'), size: list.length, upper: 'ok'.toUpperCase() }
  `)
})
