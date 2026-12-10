import { OP, OP_ARITY } from './opcodes.js'

const ENDS = new Set([OP.JUMP, OP.RETURN, OP.THROW, OP.LOAD_FAST_RETURN])
const TARGETED = new Set([OP.JUMP, OP.JUMP_IF_FALSE, OP.JUMP_IF_TRUE, OP.JUMP_IF_NOT_NULLISH, OP.PUSH_HANDLER])

function fuseSuperOps(actions, mask) {
  if (!mask || actions.length < 3) return actions
  const out = []
  let i = 0
  while (i < actions.length) {
    const op = actions[i]
    const arity = OP_ARITY[op] ?? 0
    const nextIdx = i + 1 + arity
    if (nextIdx < actions.length) {
      const nextOp = actions[nextIdx]
      if ((mask & 1) && op === OP.LOAD_SLOT && nextOp === OP.PUSH_CONST) {
        out.push(OP.SUP_SLOT_CONST, actions[i + 1], actions[nextIdx + 1])
        i = nextIdx + 2
        continue
      }
      if ((mask & 2) && op === OP.LOAD_SLOT && nextOp === OP.PUSH_0) {
        out.push(OP.SUP_SLOT_0, actions[i + 1])
        i = nextIdx + 1
        continue
      }
      if ((mask & 4) && op === OP.LOAD_SLOT && nextOp === OP.PUSH_1) {
        out.push(OP.SUP_SLOT_1, actions[i + 1])
        i = nextIdx + 1
        continue
      }
      if ((mask & 8) && op === OP.PUSH_CONST && nextOp === OP.RETURN) {
        out.push(OP.SUP_CONST_RET, actions[i + 1])
        i = nextIdx + 1
        continue
      }
      if ((mask & 16) && op === OP.LOAD_SLOT && nextOp === OP.LOAD_SLOT) {
        out.push(OP.SUP_SLOT_SLOT, actions[i + 1], actions[nextIdx + 1])
        i = nextIdx + 2
        continue
      }
      if ((mask & 32) && op === OP.LOAD_SLOT && nextOp === OP.BIN) {
        out.push(OP.SUP_SLOT_BIN, actions[i + 1], actions[nextIdx + 1])
        i = nextIdx + 2
        continue
      }
      if ((mask & 64) && op === OP.PUSH_CONST && nextOp === OP.BIN) {
        out.push(OP.SUP_CONST_BIN, actions[i + 1], actions[nextIdx + 1])
        i = nextIdx + 2
        continue
      }
      if ((mask & 128) && op === OP.STORE_SLOT && nextOp === OP.POP) {
        out.push(OP.SUP_STORE_POP, actions[i + 1])
        i = nextIdx + 1
        continue
      }
    }
    out.push(op)
    for (let k = 1; k <= arity; k++) out.push(actions[i + k])
    i = nextIdx
  }
  return out
}

// Builds Execution Capsules and Continuation Relations from an instruction sequence.
// Conforms to AXR Section 6 (Execution Capsule) & Section 7 (Continuation Handoff).
export function buildCapsules(code, shuffle = true, deadCapsules = true, superOpsMask = 0, binMap = null, unMap = null) {
  const leaders = new Set([0])
  let pc = 0
  let insnsInBlock = 0
  while (pc < code.length) {
    if (leaders.has(pc)) insnsInBlock = 0
    const op = code[pc]
    const arity = OP_ARITY[op] ?? 0
    const next = pc + 1 + arity
    insnsInBlock++
    if (TARGETED.has(op)) {
      leaders.add(code[pc + 1])
      leaders.add(next)
      insnsInBlock = 0
    } else if (ENDS.has(op)) {
      leaders.add(next)
      insnsInBlock = 0
    } else if (shuffle && insnsInBlock >= 5 && next < code.length) {
      leaders.add(next)
      insnsInBlock = 0
    }
    pc = next
  }
  leaders.add(code.length)
  const sorted = [...leaders].filter(v => v >= 0).sort((a, b) => a - b)
  const idAt = new Map(sorted.map((value, index) => [value, index]))

  // Each Capsule contains fused execution actions and an explicit continuation handoff.
  const capsules = sorted.map((start, index) => {
    const end = sorted[index + 1] ?? code.length
    const actions = []
    let at = start
    while (at < end) {
      const op = code[at]
      const arity = OP_ARITY[op] ?? 0
      actions.push(op)
      for (let k = 1; k <= arity; k++) actions.push(code[at + k])
      at += 1 + arity
    }

    // Ensure all capsules have explicit continuation handoff
    let last = null
    let cursor = 0
    while (cursor < actions.length) {
      last = actions[cursor]
      cursor += 1 + (OP_ARITY[last] ?? 0)
    }
    if (!ENDS.has(last)) actions.push(OP.JUMP, end)
    return actions
  })

  // Rewrite continuation targets to Capsule IDs
  for (let b = 0; b < capsules.length; b++) {
    const actions = capsules[b]
    let at = 0
    while (at < actions.length) {
      const op = actions[at]
      const arity = OP_ARITY[op] ?? 0
      if (TARGETED.has(op)) actions[at + 1] = idAt.get(actions[at + 1])
      at += 1 + arity
    }
    if (superOpsMask) capsules[b] = fuseSuperOps(actions, superOpsMask)
  }

  // Inject dead / opaque capsules (AXR Section 10.1 & 6.1)
  if (deadCapsules && capsules.length > 2) {
    const bAdd = binMap ? binMap[0] : 0
    const bMul = binMap ? binMap[2] : 2
    const bEq = binMap ? binMap[8] : 8
    const bNeq = binMap ? binMap[9] : 9
    const bGte = binMap ? binMap[13] : 13
    const bAnd = binMap ? binMap[14] : 14
    const bOr = binMap ? binMap[15] : 15
    const bXor = binMap ? binMap[16] : 16
    const uNeg = unMap ? unMap[0] : 0
    const uPlus = unMap ? unMap[1] : 1
    const uNot = unMap ? unMap[2] : 2
    const uBitNot = unMap ? unMap[3] : 3
    const uTypeof = unMap ? unMap[4] : 4

    const origCount = capsules.length
    const junkCount = Math.min(5, Math.max(2, Math.floor(origCount / 3)))
    for (let j = 0; j < junkCount; j++) {
      const target = Math.floor(Math.random() * origCount)
      const alt = Math.floor(Math.random() * origCount)
      const variant = j % 4
      if (variant === 0) {
        capsules.push([OP.PUSH_1, OP.PUSH_0, OP.BIN, bAdd, OP.JUMP_IF_FALSE, alt, OP.JUMP, target])
      } else if (variant === 1) {
        capsules.push([OP.PUSH_0, OP.PUSH_1, OP.BIN, bAnd, OP.POP, OP.MAKE_ARRAY, 0, OP.POP, OP.JUMP, target])
      } else if (variant === 2) {
        capsules.push([OP.PUSH_1, OP.DUP, OP.BIN, bXor, OP.JUMP_IF_TRUE, alt, OP.JUMP, target])
      } else {
        capsules.push([OP.MAKE_OBJECT, 0, OP.UN, uTypeof, OP.POP, OP.PUSH_1, OP.UN, uBitNot, OP.JUMP_IF_FALSE, target, OP.JUMP, alt])
      }
    }

    // Diverse state/arithmetic/bitwise MBA opaque predicates (resistant to single-template peephole removal)
    const predicates = [
      // ((this | 0) + ~(this | 0)) === ~0 -> always true
      { seq: [OP.PUSH_THIS, OP.PUSH_0, OP.BIN, bOr, OP.DUP, OP.UN, uBitNot, OP.BIN, bAdd, OP.PUSH_0, OP.UN, uBitNot, OP.BIN, bEq], jumpOnTrue: true },
      // (((this | 0) ^ 1) ^ 1) === (this | 0) -> always true
      { seq: [OP.PUSH_THIS, OP.PUSH_0, OP.BIN, bOr, OP.DUP, OP.PUSH_1, OP.BIN, bXor, OP.PUSH_1, OP.BIN, bXor, OP.BIN, bEq], jumpOnTrue: true },
      // (((this & 1) * ((this & 1) + 1)) & 1) === 0 -> always true (even product)
      { seq: [OP.PUSH_THIS, OP.PUSH_1, OP.BIN, bAnd, OP.DUP, OP.PUSH_1, OP.BIN, bAdd, OP.BIN, bMul, OP.PUSH_1, OP.BIN, bAnd, OP.PUSH_0, OP.BIN, bEq], jumpOnTrue: true },
      // ((this & 1) | 1) >= (this & 1) -> always true
      { seq: [OP.PUSH_THIS, OP.PUSH_1, OP.BIN, bAnd, OP.PUSH_1, OP.BIN, bOr, OP.PUSH_THIS, OP.PUSH_1, OP.BIN, bAnd, OP.BIN, bGte], jumpOnTrue: true },
      // (((this & 1) * ((this & 1) + 1)) & 1) !== 0 -> always false
      { seq: [OP.PUSH_THIS, OP.PUSH_1, OP.BIN, bAnd, OP.DUP, OP.PUSH_1, OP.BIN, bAdd, OP.BIN, bMul, OP.PUSH_1, OP.BIN, bAnd, OP.PUSH_0, OP.BIN, bNeq], jumpOnTrue: false },
      // ((this | 0) + ~(this | 0)) === 0 -> always false (since x + ~x === -1)
      { seq: [OP.PUSH_THIS, OP.PUSH_0, OP.BIN, bOr, OP.DUP, OP.UN, uBitNot, OP.BIN, bAdd, OP.PUSH_0, OP.BIN, bEq], jumpOnTrue: false },
      // typeof this !== undefined -> always true
      { seq: [OP.PUSH_THIS, OP.UN, uTypeof, OP.PUSH_UNDEF, OP.BIN, bNeq], jumpOnTrue: true },
      // !(typeof this) -> always false
      { seq: [OP.PUSH_THIS, OP.UN, uTypeof, OP.UN, uNot], jumpOnTrue: false }
    ]
    let splitBudget = Math.min(8, Math.max(2, Math.floor(origCount / 3)))
    for (let b = 0; b < origCount && splitBudget > 0; b++) {
      const cap = capsules[b]
      let cursor = 0
      let lastAt = -1
      while (cursor < cap.length) {
        lastAt = cursor
        cursor += 1 + (OP_ARITY[cap[cursor]] ?? 0)
      }
      if (lastAt >= 0 && cap[lastAt] === OP.JUMP && lastAt + 2 === cap.length) {
        const target = cap[lastAt + 1]
        const fakeTarget = Math.floor(Math.random() * capsules.length)
        const pred = predicates[Math.floor(Math.random() * predicates.length)]
        if (pred.jumpOnTrue) {
          cap.splice(lastAt, 2, ...pred.seq, OP.JUMP_IF_TRUE, target, OP.JUMP, fakeTarget)
        } else {
          cap.splice(lastAt, 2, ...pred.seq, OP.JUMP_IF_FALSE, target, OP.JUMP, fakeTarget)
        }
        splitBudget--
      }
    }

    // Data-Coupled Opaque Constants: synthesize 0 and 1 via diverse MBA / bitwise invariants
    const zeroSeqs = [
      [OP.PUSH_THIS, OP.PUSH_0, OP.BIN, bOr, OP.DUP, OP.UN, uBitNot, OP.BIN, bAdd, OP.UN, uBitNot],
      [OP.PUSH_THIS, OP.PUSH_1, OP.BIN, bAnd, OP.DUP, OP.PUSH_1, OP.BIN, bAdd, OP.BIN, bMul, OP.PUSH_1, OP.BIN, bAnd],
      [OP.PUSH_THIS, OP.UN, uTypeof, OP.PUSH_UNDEF, OP.BIN, bEq, OP.UN, uPlus]
    ]
    const oneSeqs = [
      [OP.PUSH_THIS, OP.PUSH_0, OP.BIN, bOr, OP.DUP, OP.UN, uBitNot, OP.BIN, bAdd, OP.UN, uNeg],
      [OP.PUSH_THIS, OP.PUSH_1, OP.BIN, bAnd, OP.DUP, OP.PUSH_1, OP.BIN, bXor, OP.BIN, bXor],
      [OP.PUSH_THIS, OP.UN, uTypeof, OP.PUSH_UNDEF, OP.BIN, bNeq, OP.UN, uPlus]
    ]
    let dataBudget = 3
    for (let b = 0; b < origCount && dataBudget > 0; b++) {
      const cap = capsules[b]
      let cursor = 0
      while (cursor < cap.length && dataBudget > 0) {
        const op = cap[cursor]
        const arity = OP_ARITY[op] ?? 0
        if (op === OP.PUSH_0) {
          const seq = zeroSeqs[Math.floor(Math.random() * zeroSeqs.length)]
          cap.splice(cursor, 1, ...seq)
          cursor += seq.length
          dataBudget--
          continue
        }
        if (op === OP.PUSH_1) {
          const seq = oneSeqs[Math.floor(Math.random() * oneSeqs.length)]
          cap.splice(cursor, 1, ...seq)
          cursor += seq.length
          dataBudget--
          continue
        }
        cursor += 1 + arity
      }
    }
  }

  // Assign unique random 16-bit opaque CFF state IDs to every capsule
  // and rewrite all control-flow targets to use state IDs instead of block indices.
  const usedStates = new Set()
  const states = new Array(capsules.length)
  for (let i = 0; i < capsules.length; i++) {
    let st
    do {
      st = ((Math.random() * 0xfff0) | 0) + 0x10
    } while (usedStates.has(st))
    usedStates.add(st)
    states[i] = st
  }
  for (const actions of capsules) {
    let at = 0
    while (at < actions.length) {
      const op = actions[at]
      const arity = OP_ARITY[op] ?? 0
      if (TARGETED.has(op)) actions[at + 1] = states[actions[at + 1]]
      at += 1 + arity
    }
  }

  // Disperse physical Capsule placement order (Non-linear Continuation Layout)
  // Include block 0 in the shuffle and prepend random dead bytes so starts[0] > 0.
  const order = []
  for (let i = 0; i < capsules.length; i++) order.push(i)
  if (shuffle) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const tmp = order[i]
      order[i] = order[j]
      order[j] = tmp
    }
  }

  const starts = new Array(capsules.length)
  const flat = []
  const preambleLen = shuffle ? (4 + Math.floor(Math.random() * 13)) : 0
  for (let p = 0; p < preambleLen; p++) flat.push(Math.floor(Math.random() * 256))
  for (const id of order) {
    starts[id] = flat.length
    const actions = capsules[id]
    let at = 0
    while (at < actions.length) {
      const op = actions[at]
      const arity = OP_ARITY[op] ?? 0
      flat.push(op)
      if (TARGETED.has(op)) {
        const tag = actions[at + 1]
        flat.push((tag >>> 8) & 0xff, tag & 0xff)
      } else {
        for (let k = 1; k <= arity; k++) flat.push(actions[at + k])
      }
      at += 1 + arity
    }
  }
  return { code: flat, blocks: starts, states, capsuleCount: capsules.length }
}
