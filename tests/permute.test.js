import test from 'node:test'
import assert from 'node:assert/strict'
import { obfuscate } from '../src/index.js'
import vm from 'node:vm'

test('opcodes are randomized between runs', () => {
  const src = 'var a = 1; var b = 2; result = a + b'
  const out1 = obfuscate(src)
  const out2 = obfuscate(src)
  
  // Extract encrypted data.m
  const match1 = out1.code.match(/"m":"([A-Za-z0-9+/=]+)"/)
  const match2 = out2.code.match(/"m":"([A-Za-z0-9+/=]+)"/)
  assert.ok(match1, 'first output has opcode map')
  assert.ok(match2, 'second output has opcode map')
  assert.notEqual(match1[1], match2[1], 'opcode maps should differ between runs')

  // Run both in VM
  const ctx1 = vm.createContext({ result: undefined })
  const ctx2 = vm.createContext({ result: undefined })
  new vm.Script(out1.code).runInContext(ctx1)
  new vm.Script(out2.code).runInContext(ctx2)
  assert.equal(ctx1.result, 3)
  assert.equal(ctx2.result, 3)
})
