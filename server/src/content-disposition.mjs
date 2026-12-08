// Content-Disposition: attachment with an ASCII fallback plus RFC 5987
// filename* so non-Latin-1 names don't trip Node's header validation.
export function attachmentDisposition(name) {
  const full = String(name)
  const ascii = full.replace(/[^ -~]/g, '_').replace(/["\\]/g, '')
  const enc = encodeURIComponent(full).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  return `attachment; filename="${ascii}"; filename*=UTF-8''${enc}`
}
