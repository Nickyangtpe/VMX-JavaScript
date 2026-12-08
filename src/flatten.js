import { OP, OP_ARITY } from './opcodes.js'

const CONDITIONAL = new Set([OP.JUMP_IF_FALSE, OP.JUMP_IF_TRUE, OP.JUMP_IF_NOT_NULLISH])
const ENDS = new Set([OP.JUMP, OP.RETURN, OP.THROW])
const TARGETED = new Set([OP.JUMP, OP.JUMP_IF_FALSE, OP.JUMP_IF_TRUE, OP.JUMP_IF_NOT_NULLISH, OP.PUSH_HANDLER])

// Split a flat instruction stream into basic blocks, rewrite jump operands to
// block ids, add opaque/dead blocks if requested, then optionally shuffle physical block order.
export function flatten(code, shuffle = true, deadBlocks = true) {
  const leaders = new Set([0])
  let pc = 0
  while (pc < code.length) {
    const op = code[pc]
    const arity = OP_ARITY[op] ?? 0
    const next = pc + 1 + arity
    if (TARGETED.has(op)) {
      leaders.add(code[pc + 1])
      leaders.add(next)
    }
    if (ENDS.has(op)) leaders.add(next)
    pc = next
  }
  leaders.add(code.length)
  const sorted = [...leaders].filter(v => v >= 0).sort((a, b) => a - b)
  const idAt = new Map(sorted.map((value, index) => [value, index]))

  const blocks = sorted.map((start, index) => {
    const end = sorted[index + 1] ?? code.length
    const out = []
    let at = start
    while (at < end) {
      const op = code[at]
      const arity = OP_ARITY[op] ?? 0
      out.push(op)
      for (let k = 1; k <= arity; k++) out.push(code[at + k])
      at += 1 + arity
    }
    // A block that falls through must now jump to its logical successor,
    // because shuffled blocks are no longer adjacent in memory.
    let last = null
    let cursor = 0
    while (cursor < out.length) {
      last = out[cursor]
      cursor += 1 + (OP_ARITY[last] ?? 0)
    }
    if (!ENDS.has(last)) out.push(OP.JUMP, end)
    return out
  })

  for (const words of blocks) {
    let at = 0
    while (at < words.length) {
      const op = words[at]
      const arity = OP_ARITY[op] ?? 0
      if (TARGETED.has(op)) words[at + 1] = idAt.get(words[at + 1])
      at += 1 + arity
    }
  }

  // Inject unreachable junk blocks with plausible random opcode patterns
  if (deadBlocks && blocks.length > 2) {
    const junkCount = Math.min(4, Math.max(1, Math.floor(blocks.length / 3)))
    for (let j = 0; j < junkCount; j++) {
      const target = Math.floor(Math.random() * blocks.length)
      // Plausible sequence: push fake const / undef / pop / jump to valid target
      blocks.push([OP.PUSH_UNDEF, OP.POP, OP.JUMP, target])
    }

    // Add an opaque predicate: replace an unconditional JUMP in a random block
    // with an opaque conditional jump that always takes the true path
    // e.g. [OP.PUSH_TRUE, OP.JUMP_IF_TRUE, target, OP.JUMP, fakeTarget]
    for (let b = 0; b < blocks.length; b++) {
      const blk = blocks[b]
      if (blk.length >= 2 && blk[blk.length - 2] === OP.JUMP) {
        const target = blk[blk.length - 1]
        const fakeTarget = Math.floor(Math.random() * blocks.length)
        blk.splice(blk.length - 2, 2, OP.PUSH_TRUE, OP.JUMP_IF_TRUE, target, OP.JUMP, fakeTarget)
        break
      }
    }
  }

  const order = [0]
  const rest = []
  for (let i = 1; i < blocks.length; i++) rest.push(i)
  if (shuffle) {
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const tmp = rest[i]
      rest[i] = rest[j]
      rest[j] = tmp
    }
  }
  order.push(...rest)

  const starts = new Array(blocks.length)
  const flat = []
  for (const id of order) {
    starts[id] = flat.length
    for (const word of blocks[id]) flat.push(word)
  }
  return { code: flat, blocks: starts }
}
