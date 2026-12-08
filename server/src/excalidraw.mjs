import LZString from 'lz-string'

// Pure helpers for Excalidraw scenes and Obsidian's excalidraw-plugin markdown
// format. No DB, no I/O — trivially testable.

export function emptyScene() {
  return JSON.stringify({
    type: 'excalidraw',
    version: 2,
    source: 'debajyotisarkar.online',
    elements: [],
    appState: {},
    files: {},
  })
}

export function isDrawingPath(rel) {
  return /\.excalidraw$/i.test(rel)
}

// Basename with the longest known extension removed (`.excalidraw.md` first).
export function drawingStem(rel) {
  const base = rel.split('/').pop()
  return base.replace(/\.excalidraw\.md$|\.excalidraw$|\.md$|\.markdown$/i, '')
}

export function toDrawingRelPath(rel) {
  const i = rel.lastIndexOf('/')
  const dir = i >= 0 ? rel.slice(0, i + 1) : ''
  return `${dir}${drawingStem(rel)}.excalidraw`
}

export function isExcalidrawMarkdown(fm) {
  return !!fm && typeof fm === 'object' && Object.hasOwn(fm, 'excalidraw-plugin')
}

// Scene object from the fenced block under `## Drawing`, or null.
export function parseDrawingBlock(body) {
  const start = body.indexOf('## Drawing')
  const m = /```(compressed-json|json)\r?\n([\s\S]*?)```/.exec(start >= 0 ? body.slice(start) : body)
  if (!m) return null
  try {
    const text = m[1] === 'compressed-json'
      ? LZString.decompressFromBase64(m[2].replace(/\s/g, ''))
      : m[2]
    if (!text) return null
    const v = JSON.parse(text)
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
}

// `fileId: [[link]]` lines of the `## Embedded Files` section.
export function parseEmbeddedFiles(body) {
  const m = /^## Embedded Files[ \t]*\r?\n([\s\S]*?)(?=^#{1,2} |^%%|(?![\s\S]))/m.exec(body)
  if (!m) return []
  const out = []
  for (const line of m[1].split(/\r?\n/)) {
    const lm = /^([^:\s]+):\s*\[\[([^\]]+)\]\]/.exec(line)
    if (lm) out.push({ fileId: lm[1], link: lm[2] })
  }
  return out
}

// Fold resolved images into scene.files as dataURLs. Never overwrites.
export function injectEmbeddedFiles(scene, embedded, lookup) {
  if (!scene.files) scene.files = {}
  for (const { fileId, link } of embedded) {
    if (scene.files[fileId]) continue
    const hit = lookup(link)
    if (!hit) continue
    scene.files[fileId] = {
      id: fileId,
      mimeType: hit.mime,
      dataURL: `data:${hit.mime};base64,${hit.data.toString('base64')}`,
      created: Date.now(),
    }
  }
  return scene
}
