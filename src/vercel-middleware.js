import { obfuscate } from './index.js'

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

export function protectHtmlInline(html, options = {}) {
  const vmxOpts = extractVmxOptions(options)
  return html.replace(SCRIPT_RE, (full, attrs, body) => {
    if (/\bsrc\s*=/i.test(attrs)) return full
    const typeMatch = attrs.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
    const scriptType = typeMatch ? (typeMatch[1] || typeMatch[2] || typeMatch[3] || '').trim().toLowerCase() : ''
    if (!ALLOWED_TYPES.has(scriptType)) return full
    if (!body || !body.trim()) return full
    try {
      const res = obfuscate(body, vmxOpts)
      const safeCode = escapeScriptClose(res.code)
      return `<script${attrs}>\n${safeCode}\n</script>`
    } catch {
      return full
    }
  })
}

export function createVercelMiddleware(options = {}) {
  const vmxOpts = extractVmxOptions(options)
  const maxBytes = (options.maxFileKb ?? 512) * 1024
  const includeHtml = options.includeHtml !== false
  const exclude = options.exclude || [/\.min\.js$/i, /^\/api\//i]
  const fetcher = options.fetch || globalThis.fetch
  const cache = new Map()
  const maxCache = options.cacheSize ?? 100

  function isExcludedPath(pathname) {
    return exclude.some((rule) => (rule instanceof RegExp ? rule.test(pathname) : pathname.includes(rule)))
  }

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
    if (isExcludedPath(url.pathname)) {
      return undefined
    }

    const headers = new Headers(request.headers)
    headers.set('x-vmx-bypass', '1')
    // Request uncompressed body from origin so we can transform text cleanly
    headers.delete('accept-encoding')

    const originRes = await fetcher(request.url, {
      method: request.method,
      headers,
      redirect: 'manual'
    })

    if (!originRes.ok) return originRes

    const ctype = (originRes.headers.get('content-type') || '').toLowerCase()
    const isJs = ctype.includes('javascript') || /\.(?:m?js|cjs)$/i.test(url.pathname)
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

    if (isJs) {
      const etag = originRes.headers.get('etag') || String(bodyText.length)
      const cacheKey = `${url.pathname}|${etag}`
      let protectedCode = cache.get(cacheKey)
      if (!protectedCode) {
        try {
          protectedCode = obfuscate(bodyText, vmxOpts).code
          cacheSet(cacheKey, protectedCode)
        } catch {
          protectedCode = bodyText
        }
      }
      outHeaders.set('x-vmx-protected', '1')
      return new Response(protectedCode, {
        status: originRes.status,
        statusText: originRes.statusText,
        headers: outHeaders
      })
    }

    const protectedHtml = protectHtmlInline(bodyText, options)
    outHeaders.set('x-vmx-protected', '1')
    return new Response(protectedHtml, {
      status: originRes.status,
      statusText: originRes.statusText,
      headers: outHeaders
    })
  }
}
