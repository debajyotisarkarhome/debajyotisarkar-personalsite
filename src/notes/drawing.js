// Pure helpers for Excalidraw drawings stored as vault items.

export function isDrawingPath(rel) {
  return typeof rel === 'string' && /\.excalidraw$/i.test(rel)
}

function emptyScene() {
  return { type: 'excalidraw', version: 2, source: 'notes', elements: [], appState: {}, files: {} }
}

// Parse a scene body; empty/invalid input yields a valid empty scene.
export function sceneFromBody(body) {
  if (!body || !String(body).trim()) return emptyScene()
  try {
    const s = JSON.parse(body)
    if (!s || typeof s !== 'object' || !Array.isArray(s.elements)) return emptyScene()
    return {
      ...emptyScene(),
      ...s,
      appState: s.appState && typeof s.appState === 'object' ? s.appState : {},
      files: s.files && typeof s.files === 'object' ? s.files : {},
    }
  } catch {
    return emptyScene()
  }
}

// Cheap content fingerprint: element id+version (bumped on every real edit) and file ids.
// Pan/zoom/selection only touch appState, so they leave this key unchanged.
export function sceneKey(elements, files) {
  const els = (elements || []).map((e) => `${e.id}:${e.version}:${e.isDeleted ? 1 : 0}`)
  return els.join(',') + '|' + Object.keys(files || {}).sort().join(',')
}

// Debounced autosave bound to ONE drawing id captured at creation, so a late
// flush can never target whichever note happens to be active by then.
export function createDrawingSaver({ id, commit, delay = 800 }) {
  let timer = null
  let pending = null // { key, getBody }
  let lastKey = null
  return {
    // First call records the baseline (Excalidraw's on-mount onChange); later calls
    // schedule a save only if the content key differs from the last committed/loaded one.
    schedule(key, getBody) {
      if (lastKey === null) {
        lastKey = key
        return
      }
      clearTimeout(timer)
      timer = null
      if (key === lastKey) {
        pending = null
        return
      }
      pending = { key, getBody }
      timer = setTimeout(() => this.flush(), delay)
    },
    // Commit any pending change now (debounce fire, unmount, or Back).
    flush() {
      clearTimeout(timer)
      timer = null
      const p = pending
      pending = null
      if (!p) return
      const body = p.getBody()
      if (body == null) return
      lastKey = p.key
      commit(id, body)
    },
    cancel() {
      clearTimeout(timer)
      timer = null
      pending = null
    },
    resetBaseline() {
      lastKey = null
    },
  }
}
