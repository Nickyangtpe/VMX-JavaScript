// Build-time polymorphic runtime transformer.
// Works identically on unminified ES source (Node) and minified esbuild bundles (Browser).

const FNV_PRIMES = [0x01000193, 0x010001b9, 0x010001cb, 0x010001ef, 0x01000203, 0x0100021b]

function makePerm(n, rng) {
  const arr = new Array(n)
  for (let i = 0; i < n; i++) arr[i] = i
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = arr[i]
    arr[i] = arr[j]
    arr[j] = tmp
  }
  return arr
}

export function generatePolyConfig(rng = Math.random) {
  return {
    blkSalt: ((Math.floor(rng() * 0x3fff) * 2) + 0x101) >>> 0,
    stSalt: (((rng() * 0xffffffff) >>> 0) || 0x85ebca6b) >>> 0,
    blkKeySalt: (((rng() * 0xffffffff) >>> 0) || 0x9e3779b1) >>> 0,
    c3Salt: (((rng() * 0xffffffff) >>> 0) || 0xc2b2ae35) >>> 0,
    fnvInit: (((rng() * 0xffffffff) >>> 0) || 0x811c9dc5) >>> 0,
    fnvPrime: FNV_PRIMES[Math.floor(rng() * FNV_PRIMES.length)] >>> 0,
    mbaVariant: Math.floor(rng() * 4),
    binMap: makePerm(22, rng),
    unMap: makePerm(6, rng)
  }
}

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = arr[i]
    arr[i] = arr[j]
    arr[j] = tmp
  }
  return arr
}

function skipString(src, i, quote) {
  i++
  while (i < src.length) {
    if (src[i] === '\\') { i += 2; continue }
    if (src[i] === quote) return i + 1
    i++
  }
  return i
}

function findMatchingBrace(src, openIdx) {
  let depth = 0
  let i = openIdx
  while (i < src.length) {
    const ch = src[i]
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = skipString(src, i, ch)
      continue
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i)
      i = nl < 0 ? src.length : nl + 1
      continue
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2)
      i = end < 0 ? src.length : end + 2
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return i
    }
    i++
  }
  return -1
}

function shuffleSwitchBody(body, poly, rng) {
  const cases = []
  let defaultClause = ''
  let curStart = -1
  let curIsDefault = false
  let braceDepth = 0
  let parenDepth = 0
  let i = 0

  while (i < body.length) {
    const ch = body[i]
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = skipString(body, i, ch)
      continue
    }
    if (ch === '/' && body[i + 1] === '/') {
      const nl = body.indexOf('\n', i)
      i = nl < 0 ? body.length : nl + 1
      continue
    }
    if (ch === '/' && body[i + 1] === '*') {
      const end = body.indexOf('*/', i + 2)
      i = end < 0 ? body.length : end + 2
      continue
    }
    if (ch === '{') braceDepth++
    else if (ch === '}') braceDepth--
    else if (ch === '(') parenDepth++
    else if (ch === ')') parenDepth--
    else if (braceDepth === 0 && parenDepth === 0) {
      const prevOk = i === 0 || !/[a-zA-Z0-9_$]/.test(body[i - 1])
      if (prevOk && body.startsWith('case', i) && /[\s(]/.test(body[i + 4] || '')) {
        if (curStart >= 0) {
          const chunk = body.slice(curStart, i)
          if (curIsDefault) defaultClause = chunk
          else cases.push(chunk)
        }
        curStart = i
        curIsDefault = false
        i += 4
        continue
      }
      if (prevOk && body.startsWith('default', i) && /[\s:]/.test(body[i + 7] || '')) {
        if (curStart >= 0) {
          const chunk = body.slice(curStart, i)
          if (curIsDefault) defaultClause = chunk
          else cases.push(chunk)
        }
        curStart = i
        curIsDefault = true
        i += 7
        continue
      }
    }
    i++
  }

  if (curStart >= 0) {
    const chunk = body.slice(curStart)
    if (curIsDefault) defaultClause = chunk
    else cases.push(chunk)
  }

  if (cases.length < 2) return body

  // Remap binary (22 cases) or unary (6 cases) operator case labels before shuffling
  if (poly) {
    if (cases.length === 22 && poly.binMap) {
      for (let k = 0; k < cases.length; k++) {
        cases[k] = cases[k].replace(/^case\s+(\d+)\s*:/, (_, num) => `case ${poly.binMap[Number(num)]}:`)
      }
    } else if (cases.length === 6 && poly.unMap) {
      for (let k = 0; k < cases.length; k++) {
        cases[k] = cases[k].replace(/^case\s+(\d+)\s*:/, (_, num) => `case ${poly.unMap[Number(num)]}:`)
      }
    }
  }

  shuffle(cases, rng)
  return cases.map(c => c.trim()).join('\n') + (defaultClause ? '\n' + defaultClause.trim() : '')
}

export function buildPolymorphicRuntime(runtimeFn, poly, rng = Math.random) {
  let src = runtimeFn.toString()

  // Replace rolling, state, constant-pool, and FNV-1a salts (hex & minified decimal)
  src = src
    .replace(/\b(?:0x4573|17779)\b/g, String(poly.blkSalt >>> 0))
    .replace(/\b(?:0x85ebca6b|2246822507)\b/g, String(poly.stSalt >>> 0))
    .replace(/\b(?:0x9e3779b1|2654435761)\b/g, String(poly.blkKeySalt >>> 0))
    .replace(/\b(?:0xc2b2ae35|3266489909)\b/g, String(poly.c3Salt >>> 0))
    .replace(/\b(?:0x811c9dc5|2166136261)\b/g, String(poly.fnvInit >>> 0))
    .replace(/\b(?:0x01000193|16777619)\b/g, String(poly.fnvPrime >>> 0))

  // Apply MBA equivalence transformation to x32(a, b) helper
  if (poly.mbaVariant === 1) {
    src = src.replace(/return\s*\(\s*([a-zA-Z_$][\w$]*)\s*\^\s*([a-zA-Z_$][\w$]*)\s*\)\s*>>>\s*0/, 'return (($1|$2)-($1&$2))>>>0')
  } else if (poly.mbaVariant === 2) {
    src = src.replace(/return\s*\(\s*([a-zA-Z_$][\w$]*)\s*\^\s*([a-zA-Z_$][\w$]*)\s*\)\s*>>>\s*0/, 'return (($1+$2)-(($1&$2)<<1))>>>0')
  } else if (poly.mbaVariant === 3) {
    src = src.replace(/return\s*\(\s*([a-zA-Z_$][\w$]*)\s*\^\s*([a-zA-Z_$][\w$]*)\s*\)\s*>>>\s*0/, 'return ((~$1&$2)|($1&~$2))>>>0')
  }

  // Shuffle cases inside every switch(...) { ... } block in the runtime
  let out = ''
  let pos = 0
  const switchRe = /\bswitch\s*\(/g
  let match
  while ((match = switchRe.exec(src)) !== null) {
    const parenStart = match.index + match[0].length - 1
    let pDepth = 1
    let j = parenStart + 1
    while (j < src.length && pDepth > 0) {
      if (src[j] === '(') pDepth++
      else if (src[j] === ')') pDepth--
      j++
    }
    while (j < src.length && /\s/.test(src[j])) j++
    if (src[j] !== '{') continue
    const braceEnd = findMatchingBrace(src, j)
    if (braceEnd < 0) continue
    out += src.slice(pos, j + 1)
    out += shuffleSwitchBody(src.slice(j + 1, braceEnd), poly, rng)
    out += '}'
    pos = braceEnd + 1
    switchRe.lastIndex = pos
  }
  out += src.slice(pos)
  return out
}
