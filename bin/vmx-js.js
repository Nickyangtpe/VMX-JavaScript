#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  protectDirectory,
  detectOutputDir,
  loadProjectConfig,
  initProject
} from '../src/protect.js'

const HELP = `VMX JavaScript CLI — Protect all web JS & HTML inline scripts for Vercel projects

Usage:
  vmx-js protect [dir] [options]   Obfuscate all .js/.mjs/.cjs and inline <script> in .html
  vmx-js init [options]            Configure an existing Vercel project (postbuild + vmx.config.json)

Options:
  --out <dir>              Write protected output to a separate directory (preserves source)
  --preset <name>          standard | hardened (default) | paranoid
  --bind-domains <list>    Comma-separated allowed hostnames (e.g. app.example.com,*.example.com)
  --clean-iframe           Enable hidden iframe clean primitive snapshot in browsers
  --runtime-guard          Enable runtime timing guard
  --strip-top-level        Strip top-level variable names
  --exclude <glob>         Exclude glob pattern (repeatable)
  --max-kb <number>        Skip files larger than N KB (default: 512)
  --no-html                Do not obfuscate inline <script> tags in .html files
  --force                  Ignore cache and re-protect all files
  --strict                 Fail on unsupported syntax instead of skipping
  --dry-run                Report what would be protected without writing files
  --json                   Output JSON summary
  -h, --help               Show help
  -v, --version            Show version
`

function parseArgs(argv) {
  const args = []
  const opts = { exclude: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') opts.help = true
    else if (a === '-v' || a === '--version') opts.version = true
    else if (a === '--out') opts.outDir = argv[++i]
    else if (a === '--preset') opts.preset = argv[++i]
    else if (a === '--bind-domains') {
      const raw = argv[++i] || ''
      opts.bindDomains = raw.split(',').map((s) => s.trim()).filter(Boolean)
    }
    else if (a === '--clean-iframe') opts.cleanIframeSnapshot = true
    else if (a === '--runtime-guard') opts.runtimeGuard = true
    else if (a === '--strip-top-level') opts.stripTopLevel = true
    else if (a === '--exclude') opts.exclude.push(argv[++i])
    else if (a === '--max-kb') opts.maxFileKb = Number(argv[++i])
    else if (a === '--no-html') opts.includeHtml = false
    else if (a === '--force') opts.force = true
    else if (a === '--strict') opts.strict = true
    else if (a === '--dry-run') opts.dryRun = true
    else if (a === '--middleware') opts.middleware = true
    else if (a === '--json') opts.json = true
    else if (!a.startsWith('-')) args.push(a)
    else {
      console.error(`Unknown option: ${a}`)
      process.exit(1)
    }
  }
  return { args, opts }
}

const { args, opts } = parseArgs(process.argv.slice(2))

if (opts.version) {
  const pkgPath = fileURLToPath(new URL('../package.json', import.meta.url))
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
  console.log(pkg.version)
  process.exit(0)
}

const cmd = args[0]
if (opts.help || !cmd) {
  console.log(HELP)
  process.exit(0)
}

if (cmd === 'init') {
  const res = initProject(process.cwd(), opts)
  if (opts.json) {
    console.log(JSON.stringify(res, null, 2))
  } else {
    console.log('VMX JavaScript initialized for Vercel project:')
    if (res.pkgPath) console.log(`  package.json: ${res.updatedPackageJson ? 'added postbuild & vmx:protect' : 'already configured'}`)
    console.log(`  vmx.config.json: ${res.createdConfig ? 'created' : 'already exists'}`)
    if (res.mwPath) console.log(`  middleware.js: ${res.createdMiddleware ? 'created' : 'already exists'}`)
    console.log('Next: run your build (e.g. npm run build) or `npx vmx-js protect`.')
  }
  process.exit(0)
}

if (cmd === 'protect') {
  const cwd = process.cwd()
  const fileCfg = loadProjectConfig(cwd)
  const merged = {
    ...fileCfg,
    ...opts,
    exclude: [...(fileCfg.exclude || []), ...(opts.exclude || [])]
  }
  const target = args[1] ? path.resolve(cwd, args[1]) : (fileCfg.targetDir ? path.resolve(cwd, fileCfg.targetDir) : detectOutputDir(cwd))
  if (!target) {
    console.error('Could not auto-detect Vercel output directory (checked .vercel/output/static, dist, build, out, .next/static, public).')
    console.error('Pass the directory explicitly: vmx-js protect <dir>')
    process.exit(1)
  }

  const summary = protectDirectory(target, merged)
  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2))
  } else {
    const tag = merged.dryRun ? '[dry-run] ' : ''
    console.log(`${tag}vmx-js protect: ${summary.targetDir}`)
    for (const f of summary.files) {
      if (f.status === 'protected') {
        const extra = f.scriptsProtected !== undefined
          ? ` (${f.scriptsProtected} inline script${f.scriptsProtected === 1 ? '' : 's'})`
          : (f.lowered ? ' (lowered -> VM)' : '')
        console.log(`  [OK] ${f.file}${extra}`)
      } else if (f.status === 'cached') {
        console.log(`  [CACHED] ${f.file}`)
      } else {
        console.log(`  [SKIP] ${f.file} — ${f.reason}`)
      }
    }
    console.log(`Summary: ${summary.protectedScripts}/${summary.totalScripts} scripts protected, ${summary.skippedScripts} skipped, ${summary.cachedFiles} cached.`)
  }
  process.exit(0)
}

console.error(`Unknown command: ${cmd}\nRun "vmx-js --help" for usage.`)
process.exit(1)
