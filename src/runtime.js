export function runtime(data, seed, _bridge, _exportName) {
  'use strict'
  const _MISS = {}
  // Host Primitive Pinning: lock native primitives before any user code or prototype tampering
  let _host = globalThis
  let _ifr = null
  if (data.f && typeof document === 'object' && document && document.createElement) {
    try {
      const parentNode = document.body || document.documentElement
      if (parentNode && parentNode.appendChild) {
        _ifr = document.createElement('iframe')
        _ifr.style.display = 'none'
        _ifr.src = 'about:blank'
        parentNode.appendChild(_ifr)
        if (_ifr.contentWindow && _ifr.contentWindow.Map) _host = _ifr.contentWindow
      }
    } catch {}
  }
  const _imul = _host.Math.imul
  const _defProp = _host.Object.defineProperty
  const _getDesc = _host.Object.getOwnPropertyDescriptor
  const _fromCharCode = _host.String.fromCharCode
  const _construct = _host.Reflect.construct
  const _fnToString = _host.Function.prototype.toString
  const _Map = _host.Map
  const _DV = _host.DataView
  const _AB = _host.ArrayBuffer
  const _idxOf = _host.String.prototype.indexOf
  if (_ifr) {
    try { _ifr.remove() } catch {}
  }
  const vmFns = new WeakSet()
  const _TDZ = {}

  const C = data.c
  const P = data.p
  const K = data.k >>> 0
  const G = data.g ? 1 : 0
  const M = data.m
  const X = data.x >>> 0
  const D = data.d
  const _now = Date.now

  function x32(a, b) { return (a ^ b) >>> 0 }

  let domSig = 0
  if (D && D.length) {
    const host = (typeof location === 'object' && location && location.hostname) ? String(location.hostname).toLowerCase() : ''
    const parts = host ? host.split('.') : []
    const candidates = host ? [host] : ['']
    for (let i = 1; i < parts.length - 1; i++) {
      candidates.push('*.' + parts.slice(i).join('.'))
    }
    let matched = false
    for (let cIdx = 0; cIdx < candidates.length && !matched; cIdx++) {
      const cand = candidates[cIdx]
      let th = 0x811c9dc5
      let hh = 0x811c9dc5
      const tStr = cand + '|vmx'
      for (let j = 0; j < tStr.length; j++) {
        const c = tStr.charCodeAt(j)
        th = _imul(th ^ (c & 0xff), 0x01000193) >>> 0
        th = _imul(th ^ ((c >>> 8) & 0xff), 0x01000193) >>> 0
      }
      for (let j = 0; j < cand.length; j++) {
        const c = cand.charCodeAt(j)
        hh = _imul(hh ^ (c & 0xff), 0x01000193) >>> 0
        hh = _imul(hh ^ ((c >>> 8) & 0xff), 0x01000193) >>> 0
      }
      for (let j = 0; j < D.length; j++) {
        if ((D[j][0] >>> 0) === th) {
          domSig = (D[j][1] ^ hh) >>> 0
          matched = true
          break
        }
      }
    }
  }

  let seedSig = 0
  if (seed !== undefined && seed !== null) {
    const sStr = String(seed)
    let sh = 0x811c9dc5
    for (let j = 0; j < sStr.length; j++) {
      const c = sStr.charCodeAt(j)
      sh = _imul(sh ^ (c & 0xff), 0x01000193) >>> 0
      sh = _imul(sh ^ ((c >>> 8) & 0xff), 0x01000193) >>> 0
    }
    seedSig = sh >>> 0
  }

  // AXR Integrity Coordinator: Two-stage environment-bound key derivation
  // Stage 1: derive DK_env from runtime body + host native signatures
  let check = (K ^ 0x811c9dc5) >>> 0
  const mix = function(v) {
    check = _imul(check ^ (v & 0xff), 0x01000193) >>> 0
    check = _imul(check ^ ((v >>> 8) & 0xff), 0x01000193) >>> 0
    check = _imul(check ^ ((v >>> 16) & 0xff), 0x01000193) >>> 0
    check = _imul(check ^ ((v >>> 24) & 0xff), 0x01000193) >>> 0
  }
  const mixStr = function(s) {
    for (let j = 0; j < s.length; j++) mix(s.charCodeAt(j))
  }
  const d1 = _getDesc(_Map.prototype, 'get')
  const d2 = _getDesc(_host.Reflect, 'construct')
  const d3 = _getDesc(_DV.prototype, 'getFloat64')
  const descOk = d1 && !d1.get && !d1.set && d2 && !d2.get && !d2.set && d3 && !d3.get && !d3.set
  const _nc = '[native code]'
  const nativeSig = (_idxOf.call(_fnToString.call(_fnToString), _nc) >= 0 ? 1 : 0)
    | (_idxOf.call(_fnToString.call(_Map.prototype.get), _nc) >= 0 ? 2 : 0)
    | (_idxOf.call(_fnToString.call(_Map.prototype.set), _nc) >= 0 ? 4 : 0)
    | (_idxOf.call(_fnToString.call(_construct), _nc) >= 0 ? 8 : 0)
    | (_idxOf.call(_fnToString.call(_imul), _nc) >= 0 ? 16 : 0)
    | (_idxOf.call(_fnToString.call(_Map), _nc) >= 0 ? 32 : 0)
    | (_idxOf.call(_fnToString.call(_idxOf), _nc) >= 0 ? 64 : 0)
    | (descOk ? 128 : 0)
  mix(X)
  mix(nativeSig)
  mix(domSig)
  mix(seedSig)
  mixStr(_fnToString.call(runtime).replace(/\s+/g, ''))
  const DK_env = x32(K, check)

  // Stage 2: derive DK from DK_env + encrypted payload metadata, then derive DK_exec from pool hash (no explicit oracle)
  check = x32(DK_env, 0x811c9dc5)
  mix(X)
  if (M) mixStr(M)
  for (let p = 0; p < P.length; p++) {
    const pr = P[p]
    mixStr(pr.c)
    for (let i = 0; i < pr.p.length; i++) mix(pr.p[i])
    mix(pr.s)
    mix(pr.a)
    mix(pr.m)
    mix(pr.n)
  }
  const DK = x32(DK_env, check)
  for (let i = 0; i < C.length; i++) {
    const e = C[i]
    if (e[0] === 's') {
      mixStr(e[1])
    } else if (e[0] === 'p') {
      const parts = e[1]
      for (let j = 0; j < parts.length; j++) mixStr(parts[j])
    } else if (e[0] === 'n' || e[0] === 'i') {
      mix(e[1])
      if (e.length > 2) mix(e[2])
    } else if (e[0] === 'r') {
      mixStr(e[1])
      mixStr(e[2])
    }
  }
  let DK_exec = x32(DK, check)

  const cache = new Array(C.length)
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

  function bytesOf(text) {
    const out = []
    let bits = 0
    let value = 0
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]
      if (ch === '=') break
      const index = _idxOf.call(B64, ch)
      if (index < 0) continue
      value = (value << 6) | index
      bits += 6
      if (bits >= 8) {
        bits -= 8
        out.push((value >> bits) & 0xff)
      }
    }
    return out
  }

  for (let p = 0; p < P.length; p++) {
    if (typeof P[p].c === 'string') P[p].c = bytesOf(P[p].c)
  }

  function decStr(text, index, keyVal) {
    const bytes = bytesOf(text)
    const kv = keyVal === undefined ? DK : keyVal
    const k1 = (kv ^ _imul(index + 1, 0x9e3779b1)) & 0xff
    const k2 = ((kv >>> 8) ^ _imul(index + 1, 0x85ebca6b)) & 0xff
    const k3 = ((kv >>> 16) ^ _imul(index + 1, 0xc2b2ae35)) & 0xff
    let out = ''
    let prev = k3
    for (let i = 0; i < bytes.length; i += 2) {
      const lo = bytes[i]
      const hi = bytes[i + 1]
      const origLo = lo ^ k1 ^ prev
      const origHi = hi ^ k2 ^ lo
      prev = hi
      out += _fromCharCode((origLo & 0xff) | ((origHi & 0xff) << 8))
    }
    return out
  }

  let opTable = null
  if (M) {
    const rawMap = decStr(M, 0, DK_env)
    opTable = new Array(256)
    for (let i = 0; i < 256; i++) opTable[i] = rawMap.charCodeAt(i)
  }

  function decNum(hi, lo, index) {
    hi = x32(hi, DK ^ _imul(index + 1, 0x85ebca6b))
    lo = x32(lo, DK ^ _imul(index + 1, 0xc2b2ae35))
    const view = new _DV(new _AB(8))
    view.setUint32(0, lo, true)
    view.setUint32(4, hi, true)
    return view.getFloat64(0, true)
  }

  function dec(index) {
    let value = cache[index]
    if (value !== undefined) return value
    const entry = C[index]
    if (entry[0] === 's') return decStr(entry[1], index)
    if (entry[0] === 'p') {
      const parts = entry[1]
      let joined = ''
      for (let i = 0; i < parts.length; i++) joined += decStr(parts[i], index * 31 + i + 1)
      return joined
    }
    if (entry[0] === 'i') value = (entry[1] ^ DK ^ _imul(index + 1, 0x9e3779b1)) >>> 0
    else if (entry[0] === 'n') value = decNum(entry[1], entry[2], index)
    // A regular expression literal creates a fresh object on every evaluation,
    // so it must not be cached (lastIndex would leak between uses).
    else return new RegExp(decStr(entry[1], index), decStr(entry[2], index))
    cache[index] = value
    return value
  }

  function find(env, name) {
    while (env) {
      if (env.v.has(name)) return env
      env = env.p
    }
    return null
  }

  function funcEnv(env) {
    while (env && !env.f) env = env.p
    return env
  }

  function isStrict(env) {
    const frame = funcEnv(env)
    return frame ? frame.s : 0
  }

  function load(env, name) {
    const owner = find(env, name)
    if (owner) {
      const binding = owner.v.get(name)
      if (binding.d) throw new ReferenceError()
      return binding.g ? globalThis[name] : binding.x
    }
    if (_bridge && typeof name !== 'number') {
      const bv = _bridge(name, undefined, 0, _MISS)
      if (bv !== _MISS) return bv
    }
    if (typeof name !== 'number' && name in globalThis) return globalThis[name]
    throw new ReferenceError()
  }

  function store(env, name, value) {
    const owner = find(env, name)
    if (owner) {
      const binding = owner.v.get(name)
      if (binding.d) throw new ReferenceError()
      if (binding.k === 2) throw new TypeError()
      if (binding.g) globalThis[name] = value
      else binding.x = value
      return value
    }
    if (_bridge && typeof name !== 'number') {
      const bv = _bridge(name, value, 1, _MISS)
      if (bv !== _MISS) return bv
    }
    if (typeof name !== 'number' && !isStrict(env)) {
      globalThis[name] = value
      return value
    }
    throw new ReferenceError()
  }

  function declare(env, name, kind) {
    if (kind === 0) {
      const frame = funcEnv(env)
      if (frame.g) {
        if (!(name in globalThis)) globalThis[name] = undefined
        frame.v.set(name, { k: 0, g: 1 })
      } else if (!frame.v.has(name)) {
        frame.v.set(name, { k: 0, x: undefined })
      }
      return
    }
    env.v.set(name, { k: kind, d: 1 })
  }

  function declareFunc(env, name, fn) {
    const frame = funcEnv(env)
    if (frame.g) {
      globalThis[name] = fn
      frame.v.set(name, { k: 0, g: 1 })
    } else {
      frame.v.set(name, { k: 0, x: fn })
    }
  }

  function typeofName(env, name) {
    const owner = find(env, name)
    if (owner) {
      const binding = owner.v.get(name)
      if (binding.d) throw new ReferenceError()
      return typeof (binding.g ? globalThis[name] : binding.x)
    }
    if (_bridge && typeof name !== 'number') {
      const bv = _bridge(name, undefined, 0, _MISS)
      if (bv !== _MISS) return typeof bv
    }
    return typeof name !== 'number' && name in globalThis ? typeof globalThis[name] : 'undefined'
  }

  function makeFn(index, env) {
    const proto = P[index]
    const arrow = proto.a
    const capturedThis = env.t
    const capturedArgs = env.a
    let fn
    if (arrow) {
      fn = (...args) => run(proto, env, capturedThis, args, fn, false, index)
    } else {
      fn = function (...args) {
        return run(proto, env, this, args, fn, false, index)
      }
    }
    vmFns.add(fn)
    // Match the observable arity and name of the original function.
    _defProp(fn, 'length', { value: proto.p.length, configurable: true })
    if (proto.n >= 0) _defProp(fn, 'name', { value: dec(proto.n), configurable: true })
    return fn
  }

  function bin(op, a, b) {
    switch (op) {
      case 0: return a + b;
      case 1: return a - b;
      case 2: return a * b;
      case 3: return a / b;
      case 4: return a % b;
      case 5: return a ** b;
      case 6: return a == b;
      case 7: return a != b;
      case 8: return a === b;
      case 9: return a !== b;
      case 10: return a < b;
      case 11: return a <= b;
      case 12: return a > b;
      case 13: return a >= b;
      case 14: return a & b;
      case 15: return a | b;
      case 16: return a ^ b;
      case 17: return a << b;
      case 18: return a >> b;
      case 19: return a >>> b;
      case 20: return a in b;
      case 21: return a instanceof b;
    }
    throw new Error()
  }

  function un(op, value) {
    switch (op) {
      case 0: return -value;
      case 1: return +value;
      case 2: return !value;
      case 3: return ~value;
      case 4: return typeof value;
      case 5: return undefined;
    }
    throw new Error()
  }

  function run(proto, parent, thisValue, args, self, isGlobal, fIdx, onEnv) {
    if (!proto.s && thisValue === undefined) thisValue = globalThis
    let env = {
      p: parent,
      v: new _Map(),
      f: 1,
      g: isGlobal ? 1 : 0,
      s: proto.s,
      t: thisValue,
      a: args,
      h: 0
    }
    if (onEnv) onEnv(env)
    const handlers = []
    const slots = []
    const sFlags = []
    env.h = 0
    for (let i = 0; i < proto.p.length; i++) {
      const pRef = proto.p[i]
      if (pRef < 0) {
        const sIdx = -pRef - 1
        sFlags[sIdx] = 0
        slots[sIdx] = args[i]
      } else {
        env.v.set(dec(pRef), { k: 0, x: args[i] })
      }
    }
    if (!proto.a) env.v.set('arguments', { k: 0, x: args })
    if (proto.m >= 0) env.v.set(dec(proto.m), { k: 0, x: self })
    else if (proto.m <= -2) {
      const sIdx = -proto.m - 2
      sFlags[sIdx] = 0
      slots[sIdx] = self
    }

    const code = proto.c
    const blocks = proto.b
    const states = proto.t
    const stack = []
    const fMix = (_imul((fIdx || 0) + 1, 0x85ebca6b) ^ _imul(code.length + 1, 0x9e3779b1)) >>> 0
    const stateMap = new _Map()
    for (let i = 0; i < states.length; i++) {
      stateMap.set((states[i] ^ ((DK_exec ^ _imul(i + 1, 0x85ebca6b) ^ fMix) >>> 0)) >>> 0, i)
    }
    let curBlock = 0
    let curState = (states[0] ^ ((DK_exec ^ 0x85ebca6b ^ fMix) >>> 0)) >>> 0
    let bs = 0
    function blk(i) {
      curBlock = i
      bs = (curState ^ _imul(i + 1, 0x1f)) & 0xff
      return (blocks[i] ^ ((DK_exec ^ _imul(i + 1, 0x9e3779b1) ^ fMix) >>> 0)) >>> 0
    }
    let cffState = curState
    let pc = -1
    let guardTick = G ? _now() : 0
    let steps = 0

    function next() {
      const pos = pc++
      const blkMix = _imul(curBlock + 1, 0x4573) + ((DK_env >>> ((curBlock & 3) * 8)) & 0xff) + ((curState ^ (curState >>> 8)) & 0xff) + bs
      const b = X ? (code[pos] ^ ((X + pos + blkMix) & 0xff)) : code[pos]
      bs = (_imul(bs, 33) + b) & 0xff
      return b
    }

    function u16() {
      return (next() << 8) | next()
    }

    function jTgt() {
      const m = (_imul(bs, 0x9e3779b1) ^ curState) & 0xffff
      return u16() ^ m
    }

    while (true) {
      if (pc < 0) {
        const idx = stateMap.get(cffState)
        if (idx === undefined) return undefined
        curState = cffState
        pc = blk(idx)
      }
      if (G && ((++steps & 0x3ff) === 0)) {
        const nowTick = _now()
        if ((nowTick - guardTick) > 5000) { DK_exec ^= 1; bs ^= 1 }
        guardTick = nowTick
      }
      if (pc >= code.length) return undefined
      try {
        const rawOp = next()
        const op = opTable ? opTable[rawOp] : rawOp
        switch (op) {
          case 1: stack.push(dec(next())); break
          case 2: stack.push(undefined); break
          case 3: stack.push(null); break
          case 4: stack.push(true); break
          case 5: stack.push(false); break
          case 6: stack.push(env.t); break
          case 7: stack.pop(); break
          case 8: stack.push(stack[stack.length - 1]); break
          case 10: stack.push(load(env, dec(next()))); break
          case 11: {
            const value = stack.pop()
            store(env, dec(next()), value)
            stack.push(value)
            break
          }
          case 12: declare(env, dec(next()), next()); break
          case 13: {
            const name = dec(next())
            const index = next()
            declareFunc(env, name, makeFn(index, env))
            break
          }
          case 14: env.v.set(dec(next()), { k: 0, x: stack.pop() }); break
          case 15: stack.push(typeofName(env, dec(next()))); break
          case 16:
            env = { p: env, v: new _Map(), f: 0, g: 0, s: env.s, t: env.t, a: env.a, h: handlers.length }
            break
          case 17: env = env.p; break
          case 18: {
            let count = next()
            while (count-- > 0 && env.p) {
              env = env.p
            }
            break
          }
          case 19: {
            const object = stack.pop()
            stack.push(object[dec(next())])
            break
          }
          case 20: {
            const value = stack.pop()
            const object = stack.pop()
            object[dec(next())] = value
            stack.push(value)
            break
          }
          case 21: {
            const key = stack.pop()
            const object = stack.pop()
            stack.push(object[key])
            break
          }
          case 22: {
            const value = stack.pop()
            const key = stack.pop()
            const object = stack.pop()
            object[key] = value
            stack.push(value)
            break
          }
          case 23: {
            const object = stack.pop()
            stack.push(delete object[dec(next())])
            break
          }
          case 24: {
            const key = stack.pop()
            const object = stack.pop()
            stack.push(delete object[key])
            break
          }
          case 25: {
            const count = next()
            const callArgs = stack.splice(stack.length - count, count)
            const callee = stack.pop()
            const thisArg = vmFns.has(callee) ? undefined : (proto.s ? undefined : globalThis)
            stack.push(callee.apply(thisArg, callArgs))
            break
          }
          case 26: {
            const name = dec(next())
            const count = next()
            const callArgs = stack.splice(stack.length - count, count)
            const object = stack.pop()
            stack.push(object[name].apply(object, callArgs))
            break
          }
          case 27: {
            const count = next()
            const callArgs = stack.splice(stack.length - count, count)
            const key = stack.pop()
            const object = stack.pop()
            stack.push(object[key].apply(object, callArgs))
            break
          }
          case 28: {
            const count = next()
            const callArgs = stack.splice(stack.length - count, count)
            const ctor = stack.pop()
            stack.push(_construct(ctor, callArgs))
            break
          }
          case 29: {
            const operator = next()
            const right = stack.pop()
            const left = stack.pop()
            stack.push(bin(operator, left, right))
            break
          }
          case 30: stack.push(un(next(), stack.pop())); break
          case 31: cffState = jTgt(); pc = -1; break
          case 32: {
            const target = jTgt()
            if (!stack.pop()) { cffState = target; pc = -1 }
            break
          }
          case 33: {
            const target = jTgt()
            if (stack.pop()) { cffState = target; pc = -1 }
            break
          }
          case 34: {
            const target = jTgt()
            const value = stack.pop()
            if (value !== null && value !== undefined) { cffState = target; pc = -1 }
            break
          }
          case 35: {
            const name = dec(next())
            const delta = (next() << 24) >> 24
            const prefix = next()
            const before = +load(env, name)
            const after = before + delta
            store(env, name, after)
            stack.push(prefix ? after : before)
            break
          }
          case 36: {
            const name = dec(next())
            const delta = (next() << 24) >> 24
            const prefix = next()
            const object = stack.pop()
            const before = +object[name]
            const after = before + delta
            object[name] = after
            stack.push(prefix ? after : before)
            break
          }
          case 37: {
            const delta = (next() << 24) >> 24
            const prefix = next()
            const key = stack.pop()
            const object = stack.pop()
            const before = +object[key]
            const after = before + delta
            object[key] = after
            stack.push(prefix ? after : before)
            break
          }
          case 38: return stack.pop()
          case 39: throw stack.pop()
          case 40: handlers.push({ b: jTgt(), s: stack.length, v: env }); break
          case 41: handlers.pop(); break
          case 42: stack.push(makeFn(next(), env)); break
          case 43: {
            const name = dec(next())
            env.v.set(name, { k: 0, x: load(env.p, name) })
            break
          }
          case 44: {
            const name = dec(next())
            store(env.p, name, load(env, name))
            break
          }
          case 46: {
            const count = next()
            stack.push(stack.splice(stack.length - count, count))
            break
          }
          case 47: {
            const count = next()
            const pairs = []
            for (let i = 0; i < count; i++) {
              const value = stack.pop()
              const key = stack.pop()
              pairs.push([key, value])
            }
            const object = {}
            for (let i = pairs.length - 1; i >= 0; i--) object[pairs[i][0]] = pairs[i][1]
            stack.push(object)
            break
          }
          case 48: {
            const a = stack[stack.length - 2]
            const b = stack[stack.length - 1]
            stack.push(a, b)
            break
          }
          case 49: {
            const name = dec(next())
            const owner = find(env, name)
            const value = stack.pop()
            if (!owner) {
              store(env, name, value)
              break
            }
            const binding = owner.v.get(name)
            binding.d = 0
            if (binding.g) globalThis[name] = value
            else binding.x = value
            break
          }
          case 50: stack.push(0); break
          case 51: stack.push(1); break
          case 52: {
            const name = dec(next())
            const count = next()
            const callArgs = stack.splice(stack.length - count, count)
            const callee = load(env, name)
            const thisArg = vmFns.has(callee) ? undefined : (proto.s ? undefined : globalThis)
            stack.push(callee.apply(thisArg, callArgs))
            break
          }
          case 53: {
            store(env, dec(next()), stack.pop())
            break
          }
          case 54: {
            const name = dec(next())
            const opIdx = next()
            const right = stack.pop()
            const left = load(env, name)
            const result = bin(opIdx, left, right)
            store(env, name, result)
            stack.push(result)
            break
          }
          case 55: {
            const objName = dec(next())
            const propName = dec(next())
            const obj = load(env, objName)
            stack.push(obj[propName])
            break
          }
          case 56: {
            const propName = dec(next())
            const val = stack.pop()
            const obj = stack.pop()
            obj[propName] = val
            break
          }
          case 57: {
            return load(env, dec(next()))
          }
          case 59: {
            const objName = dec(next())
            const propName = dec(next())
            const count = next()
            const callArgs = stack.splice(stack.length - count, count)
            const obj = load(env, objName)
            stack.push(obj[propName].apply(obj, callArgs))
            break
          }
          case 60: {
            const val = slots[next()]
            if (val === _TDZ) throw new ReferenceError()
            stack.push(val)
            break
          }
          case 61: {
            const sIdx = next()
            const val = stack.pop()
            if (slots[sIdx] === _TDZ) throw new ReferenceError()
            if (sFlags[sIdx] >= 2) throw new TypeError()
            slots[sIdx] = val
            stack.push(val)
            break
          }
          case 62: {
            const sIdx = next()
            const kind = next()
            if (kind === 0) {
              if (sFlags[sIdx] === undefined) {
                sFlags[sIdx] = 0
                slots[sIdx] = undefined
              }
            } else {
              sFlags[sIdx] = kind
              slots[sIdx] = _TDZ
            }
            break
          }
          case 63: {
            const sIdx = next()
            slots[sIdx] = stack.pop()
            if (sFlags[sIdx] === 2) sFlags[sIdx] = 3
            break
          }
          case 64: {
            const sIdx = next()
            const delta = (next() << 24) >> 24
            const prefix = next()
            if (slots[sIdx] === _TDZ) throw new ReferenceError()
            if (sFlags[sIdx] >= 2) throw new TypeError()
            const before = +slots[sIdx]
            const after = before + delta
            slots[sIdx] = after
            stack.push(prefix ? after : before)
            break
          }
          case 65: {
            const sIdx = next()
            const fn = makeFn(next(), env)
            sFlags[sIdx] = 0
            slots[sIdx] = fn
            break
          }
          case 66: {
            const val = slots[next()]
            if (val === _TDZ) throw new ReferenceError()
            stack.push(val, dec(next()))
            break
          }
          case 67: {
            const val = slots[next()]
            if (val === _TDZ) throw new ReferenceError()
            stack.push(val, 0)
            break
          }
          case 68: {
            const val = slots[next()]
            if (val === _TDZ) throw new ReferenceError()
            stack.push(val, 1)
            break
          }
          case 69: {
            return dec(next())
          }
          case 70: {
            const v1 = slots[next()]
            if (v1 === _TDZ) throw new ReferenceError()
            const v2 = slots[next()]
            if (v2 === _TDZ) throw new ReferenceError()
            stack.push(v1, v2)
            break
          }
          case 71: {
            const v = slots[next()]
            if (v === _TDZ) throw new ReferenceError()
            const operator = next()
            const left = stack.pop()
            stack.push(bin(operator, left, v))
            break
          }
          case 72: {
            const right = dec(next())
            const operator = next()
            const left = stack.pop()
            stack.push(bin(operator, left, right))
            break
          }
          case 73: {
            const sIdx = next()
            const val = stack.pop()
            if (slots[sIdx] === _TDZ) throw new ReferenceError()
            if (sFlags[sIdx] >= 2) throw new TypeError()
            slots[sIdx] = val
            break
          }
          case 45: break
          default: throw new Error()
        }
      } catch (error) {
        if (!handlers.length) throw error
        const handler = handlers.pop()
        stack.length = handler.s
        env = handler.v
        stack.push(error)
        cffState = handler.b
        pc = -1
      }
    }
  }

  const main = P[0]
  if (!main) return
  if (_exportName) {
    let _rootEnv = null
    run(main, null, globalThis, [], null, false, undefined, (e) => { _rootEnv = e })
    return _rootEnv && _rootEnv.v.has(_exportName) ? _rootEnv.v.get(_exportName).x : undefined
  }
  run(main, null, globalThis, [], null, true)
}
