import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import vm from 'node:vm'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  protectJs,
  protectHtml,
  protectDirectory,
  detectOutputDir,
  initProject
} from '../src/protect.js'
import { createVercelMiddleware } from '../src/vercel-middleware.js'

const ROOT = fileURLToPath(new URL('../', import.meta.url))

function makeTempDir(prefix = 'vmx-protect-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

test('protectJs obfuscates directly and lowers optional chaining / nullish coalescing via esbuild', () => {
  const src = 'var user = { profile: { score: 40 } }; result = (user?.profile?.score ?? 0) + 2;'
  const res = protectJs(src)
  assert.equal(res.ok, true)
  assert.equal(res.skipped, false)
  assert.equal(res.lowered, true)

  const ctx = vm.createContext({ result: undefined })
  new vm.Script(res.code).runInContext(ctx)
  assert.equal(ctx.result, 42)
})

test('protectJs skips unsupported syntax gracefully by default and throws in strict mode', () => {
  const bad = 'class Widget { render() { return 1 } }'
  const skipped = protectJs(bad)
  assert.equal(skipped.ok, false)
  assert.equal(skipped.skipped, true)
  assert.ok(skipped.reason.includes('UNSUPPORTED_SYNTAX'))

  assert.throws(() => protectJs(bad, { strict: true }))
})

test('protectHtml obfuscates inline scripts while preserving external src and JSON scripts', () => {
  const html = [
    '<!doctype html><html><head>',
    '<script type="application/json">{"secret":123}</script>',
    '<script src="/app.js"></script>',
    '</head><body>',
    '<script>window.ans = 20 + 22;</script>',
    '</body></html>'
  ].join('\n')

  const res = protectHtml(html)
  assert.equal(res.scriptsTotal, 1)
  assert.equal(res.scriptsProtected, 1)
  assert.equal(res.scriptsSkipped, 0)
  assert.ok(res.code.includes('<script type="application/json">{"secret":123}</script>'))
  assert.ok(res.code.includes('<script src="/app.js"></script>'))
  assert.ok(!res.code.includes('window.ans = 20 + 22'))

  const match = res.code.match(/<body>\s*<script>([\s\S]*?)<\/script>/i)
  assert.ok(match)
  const ctx = vm.createContext({ window: {} })
  new vm.Script(match[1]).runInContext(ctx)
  assert.equal(ctx.window.ans, 42)
})

test('protectDirectory works in --out mode and preserves assets/exclusions', () => {
  const tmp = makeTempDir()
  try {
    const srcDir = path.join(tmp, 'src')
    const outDir = path.join(tmp, 'dist')
    fs.mkdirSync(path.join(srcDir, 'js'), { recursive: true })
    fs.writeFileSync(path.join(srcDir, 'style.css'), 'body { color: #000; }')
    fs.writeFileSync(path.join(srcDir, 'js', 'vendor.min.js'), 'var VENDOR = 1;')
    fs.writeFileSync(path.join(srcDir, 'js', 'main.js'), 'window.mainVal = 7 * 6;')
    fs.writeFileSync(path.join(srcDir, 'index.html'), '<script>window.inlineVal = 99;</script>')

    const summary = protectDirectory(srcDir, { outDir })
    assert.equal(summary.protectedFiles, 2)
    assert.equal(summary.protectedScripts, 2)
    assert.equal(summary.skippedFiles, 1) // vendor.min.js
    assert.equal(fs.readFileSync(path.join(outDir, 'style.css'), 'utf8'), 'body { color: #000; }')
    assert.equal(fs.readFileSync(path.join(outDir, 'js', 'vendor.min.js'), 'utf8'), 'var VENDOR = 1;')
    // Source remains untouched
    assert.equal(fs.readFileSync(path.join(srcDir, 'js', 'main.js'), 'utf8'), 'window.mainVal = 7 * 6;')

    const ctx = vm.createContext({ window: {} })
    new vm.Script(fs.readFileSync(path.join(outDir, 'js', 'main.js'), 'utf8')).runInContext(ctx)
    assert.equal(ctx.window.mainVal, 42)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('protectDirectory caches in-place runs to avoid double-obfuscation', () => {
  const tmp = makeTempDir()
  try {
    fs.writeFileSync(path.join(tmp, 'app.js'), 'result = 10 + 5;')
    const first = protectDirectory(tmp)
    assert.equal(first.protectedFiles, 1)
    const onceCode = fs.readFileSync(path.join(tmp, 'app.js'), 'utf8')

    const second = protectDirectory(tmp)
    assert.equal(second.cachedFiles, 1)
    assert.equal(second.protectedFiles, 0)
    assert.equal(fs.readFileSync(path.join(tmp, 'app.js'), 'utf8'), onceCode)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('initProject, detectOutputDir, and CLI vmx-js protect an existing Vercel project', () => {
  const tmp = makeTempDir()
  try {
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({
      name: 'demo-vercel-app',
      scripts: { build: 'echo built' }
    }, null, 2))
    fs.mkdirSync(path.join(tmp, 'dist'), { recursive: true })
    fs.writeFileSync(path.join(tmp, 'dist', 'app.js'), 'globalThis.ok = 123;')
    fs.writeFileSync(path.join(tmp, 'dist', 'index.html'), '<script>globalThis.inlineOk = 456;</script>')

    const cliPath = path.join(ROOT, 'bin', 'vmx-js.js')
    execFileSync(process.execPath, [cliPath, 'init', '--preset', 'hardened'], { cwd: tmp })

    const pkg = JSON.parse(fs.readFileSync(path.join(tmp, 'package.json'), 'utf8'))
    assert.equal(pkg.scripts.postbuild, 'vmx-js protect')
    assert.equal(pkg.scripts['vmx:protect'], 'vmx-js protect')
    assert.ok(fs.existsSync(path.join(tmp, 'vmx.config.json')))
    assert.equal(detectOutputDir(tmp), path.join(tmp, 'dist'))

    const out = execFileSync(process.execPath, [cliPath, 'protect', '--json'], { cwd: tmp, encoding: 'utf8' })
    const summary = JSON.parse(out)
    assert.equal(summary.protectedFiles, 2)
    assert.equal(summary.protectedScripts, 2)

    const ctx = vm.createContext({})
    new vm.Script(fs.readFileSync(path.join(tmp, 'dist', 'app.js'), 'utf8')).runInContext(ctx)
    assert.equal(ctx.ok, 123)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('internal-only protection: public/obfuscator.js and external /api/obfuscate are not exposed', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'public', 'obfuscator.js')), false, 'obfuscator.js must not be exposed in public/')
  assert.equal(fs.existsSync(path.join(ROOT, 'api', 'obfuscate.js')), false, 'api/obfuscate.js must not be exposed externally')
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8')
  assert.ok(!html.includes('obfuscator.js'), 'index.html must not load obfuscator.js')
  assert.ok(!html.includes('fetch('), 'index.html must not call obfuscate API')
})

test('createVercelMiddleware automatically intercepts and obfuscates outgoing .js and .html responses', async () => {
  const mw = createVercelMiddleware({
    preset: 'hardened',
    fetch: async (url) => {
      if (url.endsWith('/app.js')) {
        return new Response('globalThis.mwVal = 19 + 23;', {
          status: 200,
          headers: { 'content-type': 'application/javascript; charset=utf-8', etag: '"v1"' }
        })
      }
      if (url.endsWith('/index.html')) {
        return new Response('<html><body><script>globalThis.htmlVal = 7 * 6;</script></body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' }
        })
      }
      return new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } })
    }
  })

  // 1. Outgoing JS is obfuscated
  const jsRes = await mw(new Request('https://example.vercel.app/app.js'))
  assert.equal(jsRes.headers.get('x-vmx-protected'), '1')
  const jsCode = await jsRes.text()
  assert.ok(!jsCode.includes('19 + 23'))
  const ctx = vm.createContext({})
  new vm.Script(jsCode).runInContext(ctx)
  assert.equal(ctx.mwVal, 42)

  // 2. Outgoing HTML inline script is obfuscated
  const htmlRes = await mw(new Request('https://example.vercel.app/index.html'))
  const htmlText = await htmlRes.text()
  assert.ok(!htmlText.includes('7 * 6'))
  const m = htmlText.match(/<script>([\s\S]*?)<\/script>/i)
  new vm.Script(m[1]).runInContext(ctx)
  assert.equal(ctx.htmlVal, 42)

  // 3. Bypass header prevents infinite recursion
  const bypass = await mw(new Request('https://example.vercel.app/app.js', { headers: { 'x-vmx-bypass': '1' } }))
  assert.equal(bypass, undefined)
})
