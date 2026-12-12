import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'

const root = new URL('../web/', import.meta.url)
const port = Number(process.env.PORT || 8080)
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.wav': 'audio/wav' }
const server = createServer(async (req, res) => {
  const path = req.url.split('?')[0]
  const name = path === '/' ? 'index.html' : path.slice(1)
  try {
    if (!/^([\w-]+\/)*[\w-]+\.[a-z]+$/.test(name) || !Object.hasOwn(types, extname(name))) throw Error()
    const bytes = await readFile(new URL(name, root))
    res.writeHead(200, {
      'Content-Type': types[extname(name)],
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-cache',
    })
    res.end(bytes)
  } catch { res.writeHead(404); res.end() }
})
server.listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port))
