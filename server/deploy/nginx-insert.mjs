// Pure helper shared by bootstrap.sh and its test: insert the dsnotes proxy
// `include` lines into the server block that listens on 443 ssl — never by
// server_name (Certbot's :80 redirect block shares it).
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const INCLUDE_LINES = [
  'include snippets/dsnotes-api.conf;',
  'include snippets/dsnotes-spa.conf;',
]

// Scan top-level `server {` blocks. Returns [{open, close}] indices of braces.
function serverBlocks(text) {
  const blocks = []
  let depth = 0
  let cur = null
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '#') { while (i < text.length && text[i] !== '\n') i++; continue }
    if (c === '{') {
      if (depth === 0 && /(^|[\s;}])server\s*$/.test(text.slice(Math.max(0, i - 40), i))) cur = { open: i }
      depth++
    } else if (c === '}') {
      depth--
      if (depth === 0 && cur) { cur.close = i; blocks.push(cur); cur = null }
    }
  }
  return blocks
}

// Top-level (depth 1) directive text of a block body, nested blocks and comments removed.
function topLevel(body) {
  let out = ''
  let depth = 0
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (c === '#') { while (i < body.length && body[i] !== '\n') i++; continue }
    if (c === '{') {
      // Discard the nested block's header (e.g. `location /`) back to the last `;`.
      if (depth === 0) out = out.slice(0, out.lastIndexOf(';') + 1)
      depth++
    } else if (c === '}') {
      depth--
      if (depth === 0) out += ';' // terminate the nested block so the next directive stands alone
    } else if (depth === 0) out += c
  }
  return out
}

const is443Ssl = (top) =>
  top.split(';').some((d) => /^\s*listen\s/.test(d) && /(^|[\s:])443(\s|$)/.test(d) && /\sssl(\s|$)/.test(d))

export function insertIncludes(text, lines = INCLUDE_LINES) {
  const block = serverBlocks(text).find((b) => is443Ssl(topLevel(text.slice(b.open + 1, b.close))))
  if (!block) throw new Error('no server block with `listen ... 443 ... ssl` found')
  const body = topLevel(text.slice(block.open + 1, block.close))
  const missing = lines.filter((l) => !body.includes(l))
  if (!missing.length) return text
  const insert = missing.map((l) => `\n    ${l}`).join('')
  return text.slice(0, block.open + 1) + insert + text.slice(block.open + 1)
}

// CLI: node nginx-insert.mjs <vhost-file> -> writes transformed text to stdout.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2]
  try {
    process.stdout.write(insertIncludes(readFileSync(file, 'utf8')))
  } catch (e) {
    console.error(e.message)
    process.exit(1)
  }
}
