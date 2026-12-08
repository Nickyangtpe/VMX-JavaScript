import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import os from 'node:os'
import { obfuscate, ObfuscationError } from './index.js'
import { desugarSyntax, protectProgram } from './lower.js'

const DEFAULT_EXCLUDES = [
  '**/*.min.js',
  '**/obfuscator.js',
  '**/node_modules/**',
  '**/.git/**'
]

const JS_EXTS = new Set(['.js', '.mjs', '.cjs'])
const HTML_EXTS = new Set(['.html', '.htm'])

function globToRegex(glob) {
  const norm = glob.replace(/\\/g, '/')
  let re = '^'
  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i]
    if (ch === '*') {
      if (norm[i + 1] === '*') {
        if (norm[i + 2] === '/') {
          re += '(?:.*/)?'
          i += 2
        } else {
          re += '.*'
          i += 1
        }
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

function isExcluded(relPath, patterns) {
  const norm = relPath.replace(/\\/g, '/')
  return patterns.some((re) => re.test(norm))
}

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

export function protectJs(source, options = {}) {
  if (typeof source !== 'string' || !source.trim()) {
    return { ok: true, code: source, skipped: true, reason: 'empty' }
  }
  const vmxOpts = extractVmxOptions(options)
  try {
    const res = obfuscate(source, vmxOpts)
    return { ok: true, code: res.code, skipped: false, lowered: false, stats: res.stats }
  } catch (err) {
    if (!(err instanceof ObfuscationError)) throw err
    if (options.lowerSyntax !== false && err.code === 'UNSUPPORTED_SYNTAX') {
      try {
        const desugared = desugarSyntax(source)
        const res = obfuscate(desugared, vmxOpts)
        return { ok: true, code: res.code, skipped: false, lowered: true, mode: 'full', stats: res.stats }
      } catch (err2) {
        if (options.strict) throw err2
        const partial = protectProgram(source, vmxOpts)
        if (partial.ok && partial.mode === 'partial') {
          return { ok: true, code: partial.code, skipped: false, lowered: true, mode: 'partial', stats: partial.stats }
        }
        return {
          ok: false,
          code: source,
          skipped: true,
          reason: err2 instanceof ObfuscationError ? `${err2.code}: ${err2.message}` : err2.message
        }
      }
    }
    if (options.strict) throw err
    return {
      ok: false,
      code: source,
      skipped: true,
      reason: `${err.code}: ${err.message}`
    }
  }
}

export function escapeScriptClose(code) {
  return typeof code === 'string' ? code.replace(/<\/script/gi, '<\\/script') : code
}
const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
const ALLOWED_SCRIPT_TYPES = new Set([
  '',
  'text/javascript',
  'application/javascript',
  'text/ecmascript',
  'application/ecmascript',
  'module'
])

export function protectHtml(html, options = {}) {
  let scriptsTotal = 0
  let scriptsProtected = 0
  let scriptsSkipped = 0
  const details = []

  const code = html.replace(SCRIPT_RE, (full, attrs, body) => {
    if (/\bsrc\s*=/i.test(attrs)) return full
    const typeMatch = attrs.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
    const scriptType = typeMatch ? (typeMatch[1] || typeMatch[2] || typeMatch[3] || '').trim().toLowerCase() : ''
    if (!ALLOWED_SCRIPT_TYPES.has(scriptType)) return full
    if (!body || !body.trim()) return full

    scriptsTotal++
    const res = protectJs(body, options)
    if (res.ok && !res.skipped) {
      scriptsProtected++
      details.push({ status: 'protected', lowered: res.lowered })
      const safeCode = escapeScriptClose(res.code)
      return `<script${attrs}>\n${safeCode}\n</script>`
    }
    scriptsSkipped++
    details.push({ status: 'skipped', reason: res.reason })
    return full
  })

  return {
    code,
    scriptsTotal,
    scriptsProtected,
    scriptsSkipped,
    details
  }
}

function walkDir(dir, baseDir, out = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.vercel') {
      // Allow .vercel/output/static if explicitly targeted as root, skip nested .vercel
      if (dir !== baseDir || entry.name !== '.vercel') continue
    }
    const fullPath = path.join(dir, entry.name)
    const relPath = path.relative(baseDir, fullPath)
    if (entry.isDirectory()) {
      walkDir(fullPath, baseDir, out)
    } else if (entry.isFile()) {
      out.push({ fullPath, relPath })
    }
  }
  return out
}

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex')
}

function getCachePath(targetDir) {
  const key = sha256(path.resolve(targetDir)).slice(0, 16)
  return path.join(os.tmpdir(), `vmx-js-cache-${key}.json`)
}

function loadCache(cachePath) {
  try {
    return JSON.parse(fs.readFileSync(cachePath, 'utf8'))
  } catch {
    return {}
  }
}

export function protectDirectory(targetDir, options = {}) {
  const absTarget = path.resolve(targetDir)
  if (!fs.existsSync(absTarget) || !fs.statSync(absTarget).isDirectory()) {
    throw new Error(`Target directory does not exist: ${absTarget}`)
  }

  const outDir = options.outDir ? path.resolve(options.outDir) : null
  const inPlace = !outDir || outDir === absTarget
  const includeHtml = options.includeHtml !== false
  const maxFileBytes = (options.maxFileKb ?? 512) * 1024
  const excludeGlobs = [...DEFAULT_EXCLUDES, ...(options.exclude || [])]
  const excludeRes = excludeGlobs.map(globToRegex)
  const dryRun = options.dryRun === true

  const cachePath = inPlace ? getCachePath(absTarget) : null
  const cache = cachePath && !options.force ? loadCache(cachePath) : {}

  const allFiles = walkDir(absTarget, absTarget)
  const summary = {
    targetDir: absTarget,
    outDir: outDir || absTarget,
    totalFiles: 0,
    protectedFiles: 0,
    skippedFiles: 0,
    cachedFiles: 0,
    totalScripts: 0,
    protectedScripts: 0,
    skippedScripts: 0,
    bytesBefore: 0,
    bytesAfter: 0,
    files: []
  }

  for (const { fullPath, relPath } of allFiles) {
    const ext = path.extname(relPath).toLowerCase()
    const isJs = JS_EXTS.has(ext)
    const isHtml = includeHtml && HTML_EXTS.has(ext)
    const destPath = outDir ? path.join(outDir, relPath) : fullPath

    if (!isJs && !isHtml) {
      if (!inPlace && !dryRun) {
        fs.mkdirSync(path.dirname(destPath), { recursive: true })
        fs.copyFileSync(fullPath, destPath)
      }
      continue
    }

    if (isExcluded(relPath, excludeRes)) {
      summary.totalFiles++
      summary.skippedFiles++
      summary.files.push({ file: relPath, status: 'skipped', reason: 'excluded' })
      if (!inPlace && !dryRun) {
        fs.mkdirSync(path.dirname(destPath), { recursive: true })
        fs.copyFileSync(fullPath, destPath)
      }
      continue
    }

    const stat = fs.statSync(fullPath)
    if (stat.size > maxFileBytes) {
      summary.totalFiles++
      summary.skippedFiles++
      summary.files.push({
        file: relPath,
        status: 'skipped',
        reason: `exceeds ${Math.round(maxFileBytes / 1024)} KB limit`
      })
      if (!inPlace && !dryRun) {
        fs.mkdirSync(path.dirname(destPath), { recursive: true })
        fs.copyFileSync(fullPath, destPath)
      }
      continue
    }

    const src = fs.readFileSync(fullPath, 'utf8')
    const srcHash = sha256(src)
    summary.totalFiles++
    summary.bytesBefore += Buffer.byteLength(src, 'utf8')

    if (inPlace && cache[relPath] === srcHash) {
      summary.cachedFiles++
      summary.bytesAfter += Buffer.byteLength(src, 'utf8')
      summary.files.push({ file: relPath, status: 'cached' })
      continue
    }

    if (isJs) {
      summary.totalScripts++
      const res = protectJs(src, options)
      if (res.ok && !res.skipped) {
        summary.protectedFiles++
        summary.protectedScripts++
        summary.bytesAfter += Buffer.byteLength(res.code, 'utf8')
        summary.files.push({ file: relPath, status: 'protected', lowered: res.lowered })
        if (!dryRun) {
          fs.mkdirSync(path.dirname(destPath), { recursive: true })
          fs.writeFileSync(destPath, res.code, 'utf8')
          if (inPlace) cache[relPath] = sha256(res.code)
        }
      } else {
        summary.skippedFiles++
        summary.skippedScripts++
        summary.bytesAfter += Buffer.byteLength(src, 'utf8')
        summary.files.push({ file: relPath, status: 'skipped', reason: res.reason })
        if (!inPlace && !dryRun) {
          fs.mkdirSync(path.dirname(destPath), { recursive: true })
          fs.writeFileSync(destPath, src, 'utf8')
        }
      }
    } else if (isHtml) {
      const res = protectHtml(src, options)
      summary.totalScripts += res.scriptsTotal
      summary.protectedScripts += res.scriptsProtected
      summary.skippedScripts += res.scriptsSkipped
      if (res.scriptsProtected > 0) {
        summary.protectedFiles++
        summary.bytesAfter += Buffer.byteLength(res.code, 'utf8')
        summary.files.push({
          file: relPath,
          status: 'protected',
          scriptsProtected: res.scriptsProtected,
          scriptsSkipped: res.scriptsSkipped
        })
        if (!dryRun) {
          fs.mkdirSync(path.dirname(destPath), { recursive: true })
          fs.writeFileSync(destPath, res.code, 'utf8')
          if (inPlace) cache[relPath] = sha256(res.code)
        }
      } else {
        summary.skippedFiles++
        summary.bytesAfter += Buffer.byteLength(src, 'utf8')
        summary.files.push({
          file: relPath,
          status: 'skipped',
          reason: res.scriptsTotal === 0 ? 'no inline scripts' : 'all inline scripts skipped'
        })
        if (!inPlace && !dryRun) {
          fs.mkdirSync(path.dirname(destPath), { recursive: true })
          fs.writeFileSync(destPath, src, 'utf8')
        }
      }
    }
  }

  if (inPlace && !dryRun && cachePath) {
    fs.writeFileSync(cachePath, JSON.stringify(cache), 'utf8')
  }

  return summary
}

export function detectOutputDir(cwd = process.cwd()) {
  const absCwd = path.resolve(cwd)
  const vercelJsonPath = path.join(absCwd, 'vercel.json')
  if (fs.existsSync(vercelJsonPath)) {
    try {
      const vercelCfg = JSON.parse(fs.readFileSync(vercelJsonPath, 'utf8'))
      if (vercelCfg.outputDirectory) {
        const candidate = path.join(absCwd, vercelCfg.outputDirectory)
        if (fs.existsSync(candidate)) return candidate
      }
    } catch {}
  }

  const candidates = [
    '.vercel/output/static',
    'dist',
    'build',
    'out',
    '.next/static',
    'public'
  ]
  for (const rel of candidates) {
    const candidate = path.join(absCwd, rel)
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      return candidate
    }
  }
  return null
}

export function loadProjectConfig(cwd = process.cwd()) {
  const cfgPath = path.join(path.resolve(cwd), 'vmx.config.json')
  if (!fs.existsSync(cfgPath)) return {}
  return JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
}

export function initProject(cwd = process.cwd(), options = {}) {
  const absCwd = path.resolve(cwd)
  const pkgPath = path.join(absCwd, 'package.json')
  const cfgPath = path.join(absCwd, 'vmx.config.json')

  let updatedPackageJson = false
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
    pkg.scripts = pkg.scripts || {}
    if (!pkg.scripts['vmx:protect']) {
      pkg.scripts['vmx:protect'] = 'vmx-js protect'
      updatedPackageJson = true
    }
    if (!pkg.scripts.postbuild) {
      pkg.scripts.postbuild = 'vmx-js protect'
      updatedPackageJson = true
    } else if (!pkg.scripts.postbuild.includes('vmx-js protect')) {
      pkg.scripts.postbuild = `${pkg.scripts.postbuild} && vmx-js protect`
      updatedPackageJson = true
    }
    if (updatedPackageJson) {
      fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8')
    }
  }

  let createdConfig = false
  if (!fs.existsSync(cfgPath)) {
    const defaultCfg = {
      preset: options.preset || 'hardened',
      includeHtml: true,
      maxFileKb: 512,
      exclude: ['**/*.min.js', '**/vendor/**']
    }
    if (options.bindDomains) defaultCfg.bindDomains = options.bindDomains
    if (options.cleanIframeSnapshot) defaultCfg.cleanIframeSnapshot = true
    fs.writeFileSync(cfgPath, JSON.stringify(defaultCfg, null, 2) + '\n', 'utf8')
    createdConfig = true
  }

  let createdMiddleware = false
  const mwPath = path.join(absCwd, 'middleware.js')
  if (options.middleware && !fs.existsSync(mwPath)) {
    const mwSource = [
      "import { createVercelMiddleware } from 'vmx-javascript/middleware'",
      "",
      "export const config = {",
      "  matcher: ['/((?!api|_next/image|favicon.ico).*)']",
      "}",
      "",
      "export default createVercelMiddleware({",
      `  preset: ${JSON.stringify(options.preset || 'hardened')},`,
      "  includeHtml: true",
      "})",
      ""
    ].join('\n')
    fs.writeFileSync(mwPath, mwSource, 'utf8')
    createdMiddleware = true
  }

  return {
    pkgPath: fs.existsSync(pkgPath) ? pkgPath : null,
    cfgPath,
    mwPath: options.middleware ? mwPath : null,
    updatedPackageJson,
    createdConfig,
    createdMiddleware
  }
}
