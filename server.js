import http from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import healthHandler from './api/health.js'

const root = path.join(fileURLToPath(new URL('.', import.meta.url)), 'public')
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8'
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname === '/api/health') {
    await healthHandler(req, res)
    return
  }
  const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
  const file = path.join(root, name)
  if (!file.startsWith(root)) {
    res.statusCode = 403
    res.end('Forbidden')
    return
  }
  try {
    const data = await readFile(file)
    res.statusCode = 200
    res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.end(data)
  } catch {
    res.statusCode = 404
    res.end('Not found')
  }
})

const port = Number(process.env.PORT || 3000)
const host = process.env.HOST || '127.0.0.1'
server.listen(port, host, () => console.log(`http://${host}:${port}`))
