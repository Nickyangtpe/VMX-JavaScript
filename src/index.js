import { transformSync } from 'esbuild'
import { parse } from './parser.js'
import { Compiler } from './compiler.js'
import { buildCapsules } from './capsule.js'
import { encodeProgram, encodeDomains, computeEnvKey, computeSeedSig, randomKey } from './encode.js'
import { generateOpcodeMap, remapBytecode } from './permute.js'
import { runtime } from './runtime.js'
import { generatePolyConfig, buildPolymorphicRuntime } from './runtime-poly.js'

// UTF-8 byte length without depending on TextEncoder, so the same code runs in
// browsers, workers and Node without extra globals.
function bytes(value) {
  let size = 0
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x80) size += 1
    else if (code < 0x800) size += 2
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      size += 4
      i++
    } else size += 3
  }
  return size
}

const PRESETS = {
  standard: { controlFlow: true, permuteOpcodes: true, superInstructions: false, runtimeGuard: false, stripTopLevel: false },
  hardened: { controlFlow: true, permuteOpcodes: true, superInstructions: true, runtimeGuard: false, stripTopLevel: false },
  paranoid: { controlFlow: true, permuteOpcodes: true, superInstructions: true, runtimeGuard: true, stripTopLevel: true }
}

export function obfuscate(source, options = {}) {
  const clock = globalThis.performance
  const started = clock ? clock.now() : Date.now()
  const base = PRESETS[options.preset] || PRESETS.hardened
  const cfg = { ...base, ...options }
  const ast = parse(source)
  const poly = generatePolyConfig()
  const { protos, consts } = new Compiler(ast, {
    stripTopLevel: cfg.stripTopLevel === true,
    binMap: poly.binMap,
    unMap: poly.unMap
  }).compile()

  let instructions = 0
  let blockCount = 0
  const mapping = cfg.permuteOpcodes !== false ? generateOpcodeMap() : null
  const operandMask = mapping ? mapping.operandMask : 0
  const key = randomKey()
  const rawRtSrc = buildPolymorphicRuntime(runtime, poly)
  const rtSrc = transformSync(`export default ${rawRtSrc}`, {
    minify: true,
    legalComments: 'none',
    target: 'es2020'
  }).code
    .replace(/^export default\s*/, '')
    .replace(/[\r\n]+/g, '')
    .replace(/;\s*$/, '')
  const rtCompact = rtSrc.replace(/\s+/g, '')
  const { entries: domEntries, domSig } = encodeDomains(cfg.bindDomains, poly)
  const seedSig = computeSeedSig(cfg.seed, poly)
  const envKey = computeEnvKey(key, operandMask, rtCompact, 0xff, domSig, poly, seedSig)
  const superOpsMask = cfg.superInstructions !== false ? ((Math.floor(Math.random() * 254) + 1) | 1) : 0

  for (const proto of protos) {
    const caps = buildCapsules(proto.code, cfg.controlFlow !== false, cfg.controlFlow !== false, superOpsMask, poly.binMap, poly.unMap)
    proto.code = mapping ? remapBytecode(caps.code, mapping.toObf, operandMask, caps.blocks, envKey, caps.states, poly) : caps.code
    proto.blocks = caps.blocks
    proto.states = caps.states
    instructions += caps.code.length
    blockCount += caps.capsuleCount
  }

  const data = encodeProgram(protos, consts, key, mapping ? mapping.toOrig : null, operandMask, cfg.runtimeGuard === true, envKey, poly, domEntries, cfg.cleanIframeSnapshot === true)
  const seedArg = cfg.seedGlobal ? `globalThis[${JSON.stringify(cfg.seedGlobal)}]` : 'undefined'
  const code = cfg.exportRuntime
    ? `(${rtSrc})`
    : cfg.bridgeFactory
      ? `((__b)=>(${rtSrc})(${JSON.stringify(data)},${seedArg},__b,${JSON.stringify(cfg.exportName || '')}))`
      : (cfg.bridgeExpr !== undefined || cfg.exportName)
        ? `(${rtSrc})(${JSON.stringify(data)},${seedArg},${cfg.bridgeExpr || 'null'},${JSON.stringify(cfg.exportName || '')})`
        : `(${rtSrc})(${JSON.stringify(data)}${cfg.seedGlobal ? `,globalThis[${JSON.stringify(cfg.seedGlobal)}]` : ''});`
  const finished = clock ? clock.now() : Date.now()

  return {
    code,
    stats: {
      sourceBytes: bytes(source),
      outputBytes: bytes(code),
      instructions,
      blocks: blockCount,
      constants: consts.length,
      functions: protos.length,
      compileMs: Math.round((finished - started) * 100) / 100
    }
  }
}

export { parse } from './parser.js'
export { ObfuscationError } from './parser.js'
export { protectProgram, desugarSyntax } from './lower.js'
export {
  vmxMiddleware,
  createExpressMiddleware,
  createVercelMiddleware,
  protectHtmlInline,
  updateHtmlCsp,
  escapeScriptClose
} from './vercel-middleware.js'
