import { gzipSync } from 'node:zlib'
import { obfuscate } from '../src/index.js'

const SAMPLE = `
function isPrime(n) {
  if (n < 2) return false
  for (var i = 2; i * i <= n; i++) {
    if (n % i === 0) return false
  }
  return true
}

var primes = []
for (var n = 2; primes.length < 200; n++) {
  if (isPrime(n)) primes.push(n)
}

function summarize(list) {
  var total = 0
  for (var i = 0; i < list.length; i++) total += list[i]
  return { count: list.length, total: total, last: list[list.length - 1] }
}

console.log(JSON.stringify(summarize(primes)))
`

const rounds = Number(process.argv[2] || 20)
const sourceBytes = Buffer.byteLength(SAMPLE, 'utf8')
let compileTotal = 0
let output = 0

for (let i = 0; i < rounds; i++) {
  const started = performance.now()
  const result = obfuscate(SAMPLE)
  compileTotal += performance.now() - started
  output = result.code
}

const stats = obfuscate(SAMPLE).stats
const gzipBytes = gzipSync(output).length

console.log('source        ', sourceBytes, 'B')
console.log('output        ', Buffer.byteLength(output, 'utf8'), 'B')
console.log('output (gzip) ', gzipBytes, 'B')
console.log('compile avg   ', (compileTotal / rounds).toFixed(2), 'ms')
console.log('instructions  ', stats.instructions)
console.log('blocks        ', stats.blocks)
console.log('constants     ', stats.constants)
console.log('functions     ', stats.functions)
console.log('ratio         ', (Buffer.byteLength(output, 'utf8') / sourceBytes).toFixed(2), 'x')

import vm from 'node:vm'
const lines = []
const context = vm.createContext({ console: { log: (line) => lines.push(line) } })
new vm.Script(output).runInContext(context)
console.log('runtime check ', lines[0])

// Measure runtime overhead: native vs protected across presets
const RUN_SAMPLE = `
function isPrime(n) {
  if (n < 2) return false
  for (var i = 2; i * i <= n; i++) {
    if (n % i === 0) return false
  }
  return true
}
var count = 0
for (var n = 2; n < 1500; n++) {
  if (isPrime(n)) count++
}
`
const iters = 5
const nativeCtx = vm.createContext({})
const nativeScript = new vm.Script(RUN_SAMPLE)
// Warmup
nativeScript.runInContext(nativeCtx)
const t0 = performance.now()
for (let i = 0; i < iters; i++) nativeScript.runInContext(nativeCtx)
const nativeMs = (performance.now() - t0) / iters

console.log('\n--- Runtime Execution Overhead (Prime benchmark) ---')
console.log('native avg    ', nativeMs.toFixed(3), 'ms')

for (const preset of ['standard', 'hardened', 'paranoid']) {
  const obf = obfuscate(RUN_SAMPLE, { preset })
  const obfScript = new vm.Script(obf.code)
  const obfCtx = vm.createContext({})
  // Warmup
  obfScript.runInContext(obfCtx)
  const tStart = performance.now()
  for (let i = 0; i < iters; i++) obfScript.runInContext(obfCtx)
  const obfMs = (performance.now() - tStart) / iters
  const factor = (obfMs / nativeMs).toFixed(1)
  console.log(`${preset.padEnd(14)} ${obfMs.toFixed(2)} ms (${factor}x native)`)
}
