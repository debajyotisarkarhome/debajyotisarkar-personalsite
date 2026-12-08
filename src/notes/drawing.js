// Pure helpers for Excalidraw drawings stored as vault items.

export function isDrawingPath(rel) {
  return typeof rel === 'string' && rel.endsWith('.excalidraw')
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
