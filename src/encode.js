const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function base64(bytes) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    out += ALPHABET[a >> 2]
    out += ALPHABET[((a & 3) << 4) | ((b ?? 0) >> 4)]
    out += b === undefined ? '=' : ALPHABET[((b & 15) << 2) | ((c ?? 0) >> 6)]
    out += c === undefined ? '=' : ALPHABET[c & 63]
  }
  return out
}

function keys(key, index, poly) {
  const blkKeySalt = poly ? poly.blkKeySalt : 0x9e3779b1
  const stSalt = poly ? poly.stSalt : 0x85ebca6b
  const c3Salt = poly ? poly.c3Salt : 0xc2b2ae35
  const k1 = (key ^ Math.imul(index + 1, blkKeySalt)) & 0xff
  const k2 = ((key >>> 8) ^ Math.imul(index + 1, stSalt)) & 0xff
  const k3 = ((key >>> 16) ^ Math.imul(index + 1, c3Salt)) & 0xff
  return [k1, k2, k3]
}

export function encodeString(value, key, index, poly = null) {
  const [k1, k2, k3] = keys(key, index, poly)
  const bytes = []
  let prev = k3
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    const lo = ((code & 0xff) ^ k1 ^ prev) & 0xff
    const hi = (((code >> 8) & 0xff) ^ k2 ^ lo) & 0xff
    prev = hi
    bytes.push(lo, hi)
  }
  return base64(bytes)
}

export function encodeNumber(value, key, index = 0, poly = null) {
  const stSalt = poly ? poly.stSalt : 0x85ebca6b
  const c3Salt = poly ? poly.c3Salt : 0xc2b2ae35
  const view = new DataView(new ArrayBuffer(8))
  view.setFloat64(0, value, true)
  const lo = view.getUint32(0, true)
  const hi = view.getUint32(4, true)
  return ['n', (hi ^ key ^ Math.imul(index + 1, stSalt)) >>> 0, (lo ^ key ^ Math.imul(index + 1, c3Salt)) >>> 0]
}

export function encodeOpMap(opMap, key, poly = null) {
  if (!opMap) return ''
  let raw = ''
  for (let i = 0; i < 256; i++) raw += String.fromCharCode(opMap[i] || 0)
  return encodeString(raw, key, 0, poly)
}

function fnv1aStr(s, poly = null) {
  let h = poly ? poly.fnvInit : 0x811c9dc5
  const prime = poly ? poly.fnvPrime : 0x01000193
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h = Math.imul(h ^ (c & 0xff), prime) >>> 0
    h = Math.imul(h ^ ((c >>> 8) & 0xff), prime) >>> 0
  }
  return h >>> 0
}

export function encodeDomains(domains, poly = null) {
  if (!Array.isArray(domains) || domains.length === 0) return { entries: null, domSig: 0 }
  const domSig = (Math.floor(Math.random() * 0x7fffffff) + 1) >>> 0
  const entries = domains.map(d => {
    const norm = String(d).trim().toLowerCase()
    return [fnv1aStr(norm + '|vmx', poly), (domSig ^ fnv1aStr(norm, poly)) >>> 0]
  })
  return { entries, domSig }
}

export function computeSeedSig(seed, poly = null) {
  if (seed === undefined || seed === null) return 0
  return fnv1aStr(String(seed), poly)
}

export function computeEnvKey(key, operandMask, rtCompact = '', nativeSig = 0xff, domSig = 0, poly = null, seedSig = 0) {
  let h = (key ^ (poly ? poly.fnvInit : 0x811c9dc5)) >>> 0
  const prime = poly ? poly.fnvPrime : 0x01000193
  const mix = (val) => {
    h = Math.imul(h ^ (val & 0xff), prime) >>> 0
    h = Math.imul(h ^ ((val >>> 8) & 0xff), prime) >>> 0
    h = Math.imul(h ^ ((val >>> 16) & 0xff), prime) >>> 0
    h = Math.imul(h ^ ((val >>> 24) & 0xff), prime) >>> 0
  }
  const mixStr = (s) => {
    for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i))
  }
  mix(operandMask)
  mix(nativeSig)
  mix(domSig)
  mix(seedSig)
  if (rtCompact) mixStr(rtCompact)
  return (key ^ (h >>> 0)) >>> 0
}

export function computeCodeIntegrity(protos, envKey, encMap, operandMask, poly = null) {
  let h = (envKey ^ (poly ? poly.fnvInit : 0x811c9dc5)) >>> 0
  const prime = poly ? poly.fnvPrime : 0x01000193
  const mix = (val) => {
    h = Math.imul(h ^ (val & 0xff), prime) >>> 0
    h = Math.imul(h ^ ((val >>> 8) & 0xff), prime) >>> 0
    h = Math.imul(h ^ ((val >>> 16) & 0xff), prime) >>> 0
    h = Math.imul(h ^ ((val >>> 24) & 0xff), prime) >>> 0
  }
  const mixStr = (s) => {
    for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i))
  }
  mix(operandMask)
  if (encMap) mixStr(encMap)
  for (const proto of protos) {
    mixStr(proto.code)
    for (let i = 0; i < proto.blocks.length; i++) mix(proto.blocks[i])
    for (let i = 0; i < proto.states.length; i++) mix(proto.states[i])
    for (let i = 0; i < proto.params.length; i++) mix(proto.params[i])
    mix(proto.strict ? 1 : 0)
    mix(proto.arrow ? 1 : 0)
    mix(proto.self)
    mix(proto.name)
  }
  return h >>> 0
}

export function encodeSegmentedString(value, derivedKey, index, poly = null) {
  const count = value.length >= 16 ? 3 : 2
  const step = Math.floor(value.length / count)
  const parts = []
  let offset = 0
  for (let i = 0; i < count; i++) {
    const end = i === count - 1 ? value.length : offset + step
    parts.push(encodeString(value.slice(offset, end), derivedKey, index * 31 + i + 1, poly))
    offset = end
  }
  return ['p', parts]
}

export function finishIntegrity(codeHash, pool, poly = null) {
  let h = codeHash >>> 0
  const prime = poly ? poly.fnvPrime : 0x01000193
  const mix = (val) => {
    h = Math.imul(h ^ (val & 0xff), prime) >>> 0
    h = Math.imul(h ^ ((val >>> 8) & 0xff), prime) >>> 0
    h = Math.imul(h ^ ((val >>> 16) & 0xff), prime) >>> 0
    h = Math.imul(h ^ ((val >>> 24) & 0xff), prime) >>> 0
  }
  const mixStr = (s) => {
    for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i))
  }
  for (let i = 0; i < pool.length; i++) {
    const entry = pool[i]
    if (entry[0] === 's') {
      mixStr(entry[1])
    } else if (entry[0] === 'p') {
      const parts = entry[1]
      for (let j = 0; j < parts.length; j++) mixStr(parts[j])
    } else if (entry[0] === 'n' || entry[0] === 'i') {
      mix(entry[1])
      if (entry.length > 2) mix(entry[2])
    } else if (entry[0] === 'r') {
      mixStr(entry[1])
      mixStr(entry[2])
    }
  }
  return h >>> 0
}

export function encodeProgram(protos, consts, key, opMap, operandMask = 0, runtimeGuard = false, envKey = key, poly = null, domEntries = null, cleanIframe = false) {
  const blkKeySalt = poly ? poly.blkKeySalt : 0x9e3779b1
  const stSalt = poly ? poly.stSalt : 0x85ebca6b
  const encodedProtos = protos.map((proto, fIdx) => {
    const fMix = (Math.imul(fIdx + 1, stSalt) ^ Math.imul(proto.code.length + 1, blkKeySalt)) >>> 0
    return {
      ...proto,
      code: base64(proto.code),
      blocks: proto.blocks.map((start, i) => (start ^ ((envKey ^ Math.imul(i + 1, blkKeySalt) ^ fMix) >>> 0)) >>> 0),
      states: proto.states.map((st, i) => (st ^ ((envKey ^ Math.imul(i + 1, stSalt) ^ fMix) >>> 0)) >>> 0)
    }
  })
  const encMap = encodeOpMap(opMap, envKey, poly)
  const codeHash = computeCodeIntegrity(encodedProtos, envKey, encMap, operandMask, poly)
  const derivedKey = (envKey ^ codeHash) >>> 0
  const pool = consts.map((entry, index) => {
    if (entry.t === 'i') return ['i', (entry.v ^ derivedKey ^ Math.imul(index + 1, blkKeySalt)) >>> 0]
    if (entry.t === 's') {
      if (entry.v.length >= 8) return encodeSegmentedString(entry.v, derivedKey, index, poly)
      return ['s', encodeString(entry.v, derivedKey, index, poly)]
    }
    if (entry.t === 'n') return encodeNumber(entry.v, derivedKey, index, poly)
    return ['r', encodeString(entry.s, derivedKey, index, poly), encodeString(entry.f, derivedKey, index, poly)]
  })
  const integrity = finishIntegrity(codeHash, pool, poly)
  const payload = {
    k: key >>> 0,
    h: integrity,
    g: runtimeGuard ? 1 : 0,
    m: encMap,
    x: operandMask >>> 0,
    c: pool,
    p: encodedProtos.map(proto => ({
      c: proto.code,
      b: proto.blocks,
      t: proto.states,
      p: proto.params,
      s: proto.strict ? 1 : 0,
      a: proto.arrow ? 1 : 0,
      m: proto.self,
      n: proto.name
    }))
  }
  if (domEntries) payload.d = domEntries
  if (cleanIframe) payload.f = 1
  return payload
}

export function randomKey() {
  const crypto = globalThis.crypto
  if (crypto?.getRandomValues) return crypto.getRandomValues(new Uint32Array(1))[0]
  return (Math.random() * 0x100000000) >>> 0
}
