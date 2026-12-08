import { rm } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
for (const stale of ['public/obfuscator.js', 'public/app.js', 'api/obfuscate.js']) {
  const target = path.join(root, stale)
  if (existsSync(target)) {
    await rm(target, { force: true })
    console.log(`removed ${stale}`)
  }
}

const html = readFileSync(path.join(root, 'public', 'index.html'), 'utf8')
if (html.includes('obfuscator.js') || html.includes('/api/obfuscate')) {
  throw new Error('public/index.html must not expose obfuscator.js or /api/obfuscate')
}

console.log('verified: obfuscation engine and API are internal-only')
