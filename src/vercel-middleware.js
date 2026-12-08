import { createHash } from 'node:crypto'
import { protectProgram } from './lower.js'

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
const ALLOWED_TYPES = new Set([
  '',
  'text/javascript',
  'application/javascript',
  'text/ecmascript',
  'application/ecmascript',
  'module'
])

function extractVmxOptions(options = {}) {
  const out = {}
  if (options.preset) out.preset = options.preset
  if (options.controlFlow !== undefined) out.controlFlow = options.controlFlow
  if (options.permuteOpcodes !== undefined) out.permuteOpcodes = options.permuteOpcodes
  if (options.superInstructions !== undefined) out.superInstructions = options.superInstructions
  if (options.runtimeGuard !== undefined) out.runtimeGuard = options.runtimeGuard
  if (options.stripTopLevel !== undefined) out.stripTopLevel = options.stripTopLevel
  if (options.bindDomains) out.bindDomains = options.bindDomains
  if (options.cleanIframeSnapshot !== undefined) out.cleanIframeSnapshot = options.cleanIframeSnapshot
  if (options.seed !== undefined) out.seed = options.seed
  if (options.seedGlobal !== undefined) out.seedGlobal = options.seedGlobal
  return out
}

export function escapeScriptClose(code) {
  return typeof code === 'string' ? code.replace(/<\/script/gi, '<\\/script') : code
}

function sha256Hash(value) {
  return `'sha256-${createHash('sha256').update(value.replace(/\r\n?/g, '\n')).digest('base64')}'`
}

function isAlreadyVmxProtected(code) {
  return (
    typeof code === 'string' &&
    code.includes('{"v":1,"p":[') &&
    code.includes('"c":[')
  )
}

function globToRegex(glob) {
  let re = '^'
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        re += '.*'
        i++
      } else {
        re += '[^/]*'
      }
    } else if (ch === '?') {
      re += '[^/]'
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      re += '\\' + ch
    } else {
      re += ch
    }
  }
  re += '$'
  return new RegExp(re, 'i')
}

function compileRule(rule) {
  if (rule instanceof RegExp) return (p) => rule.test(p)
  if (typeof rule === 'function') return rule
  if (typeof rule === 'string') {
    if (rule.includes('*') || rule.includes('?')) {
      const re = globToRegex(rule)
      return (p) => re.test(p)
    }
    return (p) => p === rule
  }
  return () => false
}

function createPathMatcher(options = {}) {
  const excludeRules = (options.exclude ?? [/\.min\.js$/i, /^\/api\//i]).map(compileRule)
  const includeRules = Array.isArray(options.include)
    ? options.include.map(compileRule)
    : typeof options.include === 'function' || options.include instanceof RegExp || typeof options.include === 'string'
      ? [compileRule(options.include)]
      : null

  return function shouldProtect(pathname, req) {
    if (excludeRules.some((fn) => fn(pathname, req))) return false
    if (includeRules && includeRules.length > 0) {
      return includeRules.some((fn) => fn(pathname, req))
    }
    return true
  }
}

function collectHandlerExports(html, script) {
  const called = new Set()
  for (const match of html.matchAll(/\son[a-z]+="([^"]*)"/gi)) {
    for (const call of match[1].matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)) {
      called.add(call[1])
    }
  }
  if (called.size === 0) return ''
  const declared = new Set()
  for (const match of script.matchAll(/(?:^|\n)\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
    declared.add(match[1])
  }
  for (const match of script.matchAll(/(?:^|\n)\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\()/g)) {
    declared.add(match[1])
  }
  const names = [...called].filter((name) => declared.has(name))
  return names.length ? `\n${names.map((name) => `window.${name} = ${name};`).join(' ')}\n` : ''
}

export function updateHtmlCsp(html, existingCsp) {
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .filter((m) => m[1] && m[1].trim())
    .map((m) => sha256Hash(m[1]))
  const handlers = [...new Set([...html.matchAll(/\son[a-z]+="([^"]*)"/gi)].map((m) => sha256Hash(m[1])))]
  const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
    .filter((m) => m[1] && m[1].trim())
    .map((m) => sha256Hash(m[1]))

  const base = (existingCsp || "default-src 'none'")
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part && !/^(script-src|style-src)\b/i.test(part))

  if (!base.some((part) => /^img-src\b/i.test(part))) {
    base.push("img-src 'self' data:")
  }
  const scriptTokens = [...handlers, ...scripts].join(' ')
  base.push(scriptTokens ? `script-src 'unsafe-hashes' ${scriptTokens}` : "script-src 'self'")
  if (styles.length) {
    base.push(`style-src ${styles.join(' ')}`)
  }
  return base.join('; ')
}

export function protectHtmlInline(html, options = {}) {
  const vmxOpts = extractVmxOptions(options)
  const exportHandlers = options.exportInlineHandlers !== false
  return html.replace(SCRIPT_RE, (full, attrs, body) => {
    if (/\bsrc\s*=/i.test(attrs)) return full
    const typeMatch = attrs.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
    const scriptType = typeMatch ? (typeMatch[1] || typeMatch[2] || typeMatch[3] || '').trim().toLowerCase() : ''
    if (!ALLOWED_TYPES.has(scriptType)) return full
    if (!body || !body.trim()) return full
    if (isAlreadyVmxProtected(body)) return full
    try {
      const source = exportHandlers ? body + collectHandlerExports(html, body) : body
      const res = protectProgram(source, vmxOpts)
      if (!res.ok) return full
      const safeCode = escapeScriptClose(res.code)
      return `<script${attrs}>\n${safeCode}\n</script>`
    } catch {
      return full
    }
  })
}

function protectJsText(code, options = {}) {
  if (!code || !code.trim() || isAlreadyVmxProtected(code)) {
    return code
  }
  const vmxOpts = extractVmxOptions(options)
  try {
    const res = protectProgram(code, vmxOpts)
    return res.ok ? res.code : code
  } catch {
    return code
  }
}

export function createVercelMiddleware(options = {}) {
  const maxBytes = (options.maxFileKb ?? 2048) * 1024
  const includeHtml = options.includeHtml !== false
  const includeJs = options.includeJs !== false
  const updateCsp = options.updateCsp !== false
  const shouldProtect = createPathMatcher(options)
  const fetcher = options.fetch || globalThis.fetch
  const cache = new Map()
  const maxCache = options.cacheSize ?? 100

  function cacheSet(key, val) {
    if (cache.size >= maxCache) {
      const first = cache.keys().next().value
      cache.delete(first)
    }
    cache.set(key, val)
  }

  return async function vmxVercelMiddleware(request) {
    if (request.headers.get('x-vmx-bypass') === '1') {
      return undefined
    }

    const url = new URL(request.url)
    if (!shouldProtect(url.pathname, request)) {
      return undefined
    }

    const headers = new Headers(request.headers)
    headers.set('x-vmx-bypass', '1')
    headers.delete('accept-encoding')

    const originRes = await fetcher(request.url, {
      method: request.method,
      headers,
      redirect: 'manual'
    })

    if (!originRes.ok) return originRes

    const ctype = (originRes.headers.get('content-type') || '').toLowerCase()
    const isJs = includeJs && (ctype.includes('javascript') || /\.(?:m?js|cjs)$/i.test(url.pathname))
    const isHtml = includeHtml && (ctype.includes('text/html') || /\.html?$/i.test(url.pathname))

    if (!isJs && !isHtml) {
      return originRes
    }

    const bodyText = await originRes.text()
    if (bodyText.length > maxBytes) {
      return new Response(bodyText, {
        status: originRes.status,
        statusText: originRes.statusText,
        headers: originRes.headers
      })
    }

    const outHeaders = new Headers(originRes.headers)
    outHeaders.delete('content-encoding')
    outHeaders.delete('content-length')
    outHeaders.delete('etag')

    const digest = createHash('sha1').update(bodyText).digest('hex')
    const cacheKey = `${url.pathname}|${isJs ? 'js' : 'html'}|${digest}`
    let output = cache.get(cacheKey)

    if (!output) {
      output = isJs ? protectJsText(bodyText, options) : protectHtmlInline(bodyText, options)
      cacheSet(cacheKey, output)
    }

    if (isHtml && updateCsp) {
      const existingCsp = originRes.headers.get('content-security-policy')
      if (existingCsp || options.alwaysSetCsp) {
        outHeaders.set('content-security-policy', updateHtmlCsp(output, existingCsp))
      }
    }

    outHeaders.set('x-vmx-protected', '1')
    return new Response(output, {
      status: originRes.status,
      statusText: originRes.statusText,
      headers: outHeaders
    })
  }
}

export function createExpressMiddleware(options = {}) {
  const maxBytes = (options.maxFileKb ?? 2048) * 1024
  const includeHtml = options.includeHtml !== false
  const includeJs = options.includeJs !== false
  const updateCsp = options.updateCsp !== false
  const stripAcceptEncoding = options.stripAcceptEncoding !== false
  const shouldProtect = createPathMatcher(options)
  const cache = new Map()
  const maxCache = options.cacheSize ?? 100

  function cacheSet(key, val) {
    if (cache.size >= maxCache) {
      const first = cache.keys().next().value
      cache.delete(first)
    }
    cache.set(key, val)
  }

  return function vmxExpressMiddleware(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    if (req.headers['x-vmx-bypass'] === '1') return next()

    const pathname = req.path || new URL(req.originalUrl || req.url, 'http://localhost').pathname
    if (!shouldProtect(pathname, req)) return next()

    if (stripAcceptEncoding) {
      delete req.headers['accept-encoding']
      delete req.headers['if-none-match']
      delete req.headers['if-modified-since']
    }

    const origWrite = res.write.bind(res)
    const origEnd = res.end.bind(res)
    const origWriteHead = res.writeHead.bind(res)

    let pendingWriteHeadArgs = null
    let chunks = []
    let totalBytes = 0
    let passthrough = false

    function restoreAndFlush(extraChunk, encoding, cb) {
      res.write = origWrite
      res.end = origEnd
      res.writeHead = origWriteHead
      if (pendingWriteHeadArgs) {
        origWriteHead(...pendingWriteHeadArgs)
        pendingWriteHeadArgs = null
      }
      for (const c of chunks) origWrite(c)
      chunks = []
      if (extraChunk !== undefined) {
        return origEnd(extraChunk, encoding, cb)
      }
      return origEnd(encoding, cb)
    }

    function detectTarget() {
      if (res.statusCode !== 200) return null
      if (res.getHeader('x-vmx-protected') === '1') return null
      const enc = String(res.getHeader('content-encoding') || '').toLowerCase()
      if (enc && enc !== 'identity') return null

      const ctype = String(res.getHeader('content-type') || '').toLowerCase()
      const isJs = includeJs && (ctype.includes('javascript') || /\.(?:m?js|cjs)$/i.test(pathname))
      const isHtml = includeHtml && (ctype.includes('text/html') || /\.html?$/i.test(pathname))
      if (!isJs && !isHtml) return null
      return isJs ? 'js' : 'html'
    }

    res.writeHead = function (statusCode, statusMessage, headers) {
      let hdrs = headers
      let msg = statusMessage
      if (typeof statusMessage === 'object' && statusMessage !== null) {
        hdrs = statusMessage
        msg = undefined
      }
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) {
          if (v !== undefined) res.setHeader(k, v)
        }
      }
      res.statusCode = statusCode
      pendingWriteHeadArgs = msg !== undefined ? [statusCode, msg] : [statusCode]
      return res
    }

    res.write = function (chunk, encoding, cb) {
      if (passthrough) return origWrite(chunk, encoding, cb)
      if (!detectTarget()) {
        passthrough = true
        res.write = origWrite
        res.end = origEnd
        res.writeHead = origWriteHead
        if (pendingWriteHeadArgs) {
          origWriteHead(...pendingWriteHeadArgs)
          pendingWriteHeadArgs = null
        }
        return origWrite(chunk, encoding, cb)
      }
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? encoding : 'utf8')
      totalBytes += buf.length
      if (totalBytes > maxBytes) {
        passthrough = true
        res.write = origWrite
        res.end = origEnd
        res.writeHead = origWriteHead
        if (pendingWriteHeadArgs) {
          origWriteHead(...pendingWriteHeadArgs)
          pendingWriteHeadArgs = null
        }
        for (const c of chunks) origWrite(c)
        chunks = []
        return origWrite(buf, cb)
      }
      chunks.push(buf)
      if (typeof encoding === 'function') encoding()
      else if (typeof cb === 'function') cb()
      return true
    }

    res.end = function (chunk, encoding, cb) {
      let actualCb = cb
      let actualEnc = encoding
      let actualChunk = chunk
      if (typeof chunk === 'function') {
        actualCb = chunk
        actualChunk = undefined
        actualEnc = undefined
      } else if (typeof encoding === 'function') {
        actualCb = encoding
        actualEnc = undefined
      }

      if (passthrough) {
        return origEnd(actualChunk, actualEnc, actualCb)
      }

      const kind = detectTarget()
      if (!kind) {
        return restoreAndFlush(actualChunk, actualEnc, actualCb)
      }

      if (actualChunk !== undefined && actualChunk !== null) {
        const buf = Buffer.isBuffer(actualChunk)
          ? actualChunk
          : Buffer.from(String(actualChunk), typeof actualEnc === 'string' ? actualEnc : 'utf8')
        totalBytes += buf.length
        if (totalBytes > maxBytes) {
          return restoreAndFlush(buf, undefined, actualCb)
        }
        chunks.push(buf)
      }

      const bodyText = Buffer.concat(chunks).toString('utf8')
      chunks = []

      const digest = createHash('sha1').update(bodyText).digest('hex')
      const cacheKey = `${pathname}|${kind}|${digest}`
      let output = cache.get(cacheKey)
      if (!output) {
        output = kind === 'js' ? protectJsText(bodyText, options) : protectHtmlInline(bodyText, options)
        cacheSet(cacheKey, output)
      }

      const outBuf = Buffer.from(output, 'utf8')
      for (const h of ['content-encoding', 'content-length', 'etag', 'last-modified', 'transfer-encoding']) {
        res.removeHeader(h)
      }
      res.setHeader('Content-Length', outBuf.length)
      res.setHeader('x-vmx-protected', '1')

      if (kind === 'html' && updateCsp) {
        const existingCsp = res.getHeader('content-security-policy')
        const cspStr = Array.isArray(existingCsp) ? existingCsp.join('; ') : existingCsp ? String(existingCsp) : ''
        if (cspStr || options.alwaysSetCsp) {
          res.setHeader('Content-Security-Policy', updateHtmlCsp(output, cspStr || undefined))
        }
      }

      res.write = origWrite
      res.end = origEnd
      res.writeHead = origWriteHead
      if (pendingWriteHeadArgs) {
        origWriteHead(...pendingWriteHeadArgs)
        pendingWriteHeadArgs = null
      }
      return origEnd(outBuf, actualCb)
    }

    next()
  }
}

export const vmxMiddleware = createExpressMiddleware
