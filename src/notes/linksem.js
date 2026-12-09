// Shared link/path semantics for the notes vault. These helpers are the single
// source of truth for how targets, extensions and URLs are interpreted; both
// the Reading-view renderer (markdown.js) and the Live Preview editor
// (livepreview/livePreview.js) import from here so the two stay in lockstep.
import { resolveAttachment } from './resolve.js'

export const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i
export const hasExt = (t) => /\.[^/.]+$/.test(t)
export const isAbsoluteUrl = (u) => /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(u.trim())

const dirOf = (p) => {
  const i = String(p ?? '').lastIndexOf('/')
  return i < 0 ? '' : p.slice(0, i)
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

// Strip |alias, #sub and a leading ./ or / from a link target.
export function cleanPath(t) {
  let x = String(t)
  const pipe = x.indexOf('|')
  if (pipe >= 0) x = x.slice(0, pipe)
  const hash = x.indexOf('#')
  if (hash >= 0) x = x.slice(0, hash)
  return safeDecode(x).trim().replaceAll('\\', '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '')
}

// Resolve an attachment target to a vault rel_path, or null.
export function attachmentRel(target, env, { relativeToNote }) {
  const t = cleanPath(target)
  if (!t) return null
  if (env.attachmentIndex) {
    const hit = resolveAttachment(t, env.fromPath, env.attachmentIndex)
    if (hit) return hit
    if (relativeToNote === false) return null
  }
  if (relativeToNote && !t.includes('/')) {
    const d = dirOf(env.fromPath)
    return d ? `${d}/${t}` : t
  }
  return t
}

// Only these raster `data:image/*` subtypes are ever allowed as an image src.
// `data:image/svg+xml` is deliberately EXCLUDED: an inline SVG can carry
// <script> / event handlers and execute in the page's origin, so a data-SVG is
// an XSS vector even though it is nominally an "image". Anything not in this set
// (svg+xml, or a made-up subtype) is rejected even with allowDataImage.
const RASTER_DATA_IMAGE = /^data:image\/(png|jpeg|jpg|gif|webp|avif|bmp)[;,]/i

// URL-safety gate. Returns the url unchanged when it is safe to use as an
// href/src, else null. Safe = a relative path/fragment (no scheme), or one of
// the http(s)/mailto schemes; a RASTER `data:image/*` (png/jpeg/gif/webp/avif/
// bmp) is allowed only when the caller passes { allowDataImage: true }.
// Everything else (javascript:, data:text/html, data:image/svg+xml, vbscript:,
// file:, …) is rejected. Browsers ignore ASCII whitespace and control characters
// when parsing a scheme, so those are stripped before the scheme is read
// (defeating `java\tscript:` style smuggling).
export function safeUrl(url, { allowDataImage = false } = {}) {
  if (url == null) return null
  const s = String(url)
  const stripped = s.replace(/[\u0000- ]+/g, '')
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(stripped)
  if (!m) return s // no scheme -> relative path or fragment
  const scheme = m[1].toLowerCase()
  if (scheme === 'http' || scheme === 'https' || scheme === 'mailto') return s
  if (scheme === 'data') return allowDataImage && RASTER_DATA_IMAGE.test(stripped) ? s : null
  return null
}

// Parse an Obsidian image size hint — the part after `|` in an embed alias:
// `200` -> width 200 (height unset); `200x100` -> width 200, height 100.
// Anything that is not a pure size spec (e.g. a caption) -> both null, so the
// caller can treat the text as alt/caption instead. Pure: no DOM, unit-tested.
export function parseImageSize(hint) {
  const m = /^(\d+)(?:x(\d+))?$/.exec(String(hint ?? '').trim())
  return m ? { width: m[1], height: m[2] || null } : { width: null, height: null }
}
