import { OP, OP_ARITY } from './opcodes.js'

const HIGH_FREQ_OPS = new Set([
  OP.PUSH_CONST, OP.POP, OP.LOAD, OP.STORE, OP.DECLARE,
  OP.GET_PROP, OP.BIN, OP.JUMP, OP.JUMP_IF_FALSE, OP.JUMP_IF_TRUE,
  OP.RETURN, OP.PUSH_0, OP.PUSH_1, OP.LOAD_CALL, OP.STORE_FAST,
  OP.LOAD_BIN_STORE, OP.LOAD_GET_PROP, OP.SET_PROP_FAST, OP.LOAD_CALL_METHOD,
  OP.LOAD_SLOT, OP.STORE_SLOT
])

// Generate a random permutation of an array
function shuffleArray(array, rng) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = array[i]
    array[i] = array[j]
    array[j] = tmp
  }
  return array
}

// Builds a polymorphic many-to-one mapping for all active opcodes.
// High-frequency opcodes receive 3 distinct aliases; others receive 1-2.
export function generateOpcodeMap(rng = Math.random) {
  const originalOps = Object.values(OP)
  const availableSlots = []
  for (let i = 1; i <= 255; i++) availableSlots.push(i)
  shuffleArray(availableSlots, rng)

  const toObf = {}
  const toOrig = {}
  let cursor = 0

  for (let i = 0; i < originalOps.length; i++) {
    const orig = originalOps[i]
    const aliasCount = HIGH_FREQ_OPS.has(orig) ? 3 : 2
    const aliases = []
    for (let a = 0; a < aliasCount && cursor < availableSlots.length; a++) {
      const obf = availableSlots[cursor++]
      aliases.push(obf)
      toOrig[obf] = orig
    }
    toObf[orig] = aliases
  }
  const operandMask = Math.floor(rng() * 0xfe) + 1
  return { toObf, toOrig, operandMask }
}

const TARGETED_OPS = new Set([
  OP.JUMP, OP.JUMP_IF_FALSE, OP.JUMP_IF_TRUE, OP.JUMP_IF_NOT_NULLISH, OP.PUSH_HANDLER
])

// Remaps all opcodes in a bytecode stream using polymorphic aliases
// and applies position-coupled operand masking.
export function remapBytecode(code, toObf, operandMask = 0, blocks = null, envKey = 0, states = null, poly = null, rng = Math.random) {
  const startToBlock = blocks ? new Map(blocks.map((start, id) => [start, id])) : null
  const blkSalt = poly ? poly.blkSalt : 0x4573
  const out = []
  let pc = blocks && blocks.length ? blocks[0] : 0
  // Preserve preamble bytes (before first capsule) if any exist
  let firstStart = code.length
  if (blocks && blocks.length) {
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i] < firstStart) firstStart = blocks[i]
    }
  } else {
    firstStart = 0
  }
  for (let p = 0; p < firstStart; p++) out.push(code[p])
  pc = firstStart
  let curBlock = 0
  let bs = 0
  while (pc < code.length) {
    if (startToBlock && startToBlock.has(pc)) {
      curBlock = startToBlock.get(pc)
      const stInit = states ? states[curBlock] : 0
      bs = (stInit ^ Math.imul(curBlock + 1, 0x1f)) & 0xff
    }
    const origOp = code[pc]
    const arity = TARGETED_OPS.has(origOp) ? 2 : (OP_ARITY[origOp] ?? 0)
    const aliases = toObf[origOp]
    if (!aliases || !aliases.length) throw new Error(`Unknown opcode to remap: ${origOp}`)
    const obfOp = aliases.length === 1 ? aliases[0] : aliases[Math.floor(rng() * aliases.length)]
    const opPos = out.length
    const st = states ? states[curBlock] : 0
    const blkMix = (blocks ? Math.imul(curBlock + 1, blkSalt) : 0)
      + (envKey ? ((envKey >>> ((curBlock & 3) * 8)) & 0xff) : 0)
      + (st ? ((st ^ (st >>> 8)) & 0xff) : 0)
      + bs
    const opMask = operandMask ? ((operandMask + opPos + blkMix) & 0xff) : 0
    out.push(obfOp ^ opMask)
    bs = (Math.imul(bs, 33) + obfOp) & 0xff
    for (let k = 1; k <= arity; k++) {
      const pos = out.length
      const blkMixK = (blocks ? Math.imul(curBlock + 1, blkSalt) : 0)
        + (envKey ? ((envKey >>> ((curBlock & 3) * 8)) & 0xff) : 0)
        + (st ? ((st ^ (st >>> 8)) & 0xff) : 0)
        + bs
      const mask = operandMask ? ((operandMask + pos + blkMixK) & 0xff) : 0
      const plain = code[pc + k]
      out.push(plain ^ mask)
      bs = (Math.imul(bs, 33) + plain) & 0xff
    }
    pc += 1 + arity
  }
  return out
}
