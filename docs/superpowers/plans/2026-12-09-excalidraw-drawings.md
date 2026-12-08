# Excalidraw Drawings in the Notes Vault — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Excalidraw drawings first-class vault items (create / edit / organize / import / export) in the `/notes` app, and import existing Obsidian Excalidraw drawings faithfully.

**Architecture:** A drawing is an ordinary `notes` row whose `rel_path` ends `.excalidraw` and whose `body` is Excalidraw scene JSON — so it reuses all notes machinery with no new table. The client picks a lazy-loaded Excalidraw canvas editor over the markdown editor by that extension. Import classifies Obsidian drawings (plain `.md` with `excalidraw-plugin` frontmatter, or native `.excalidraw`), decompresses the `compressed-json` block with `lz-string`, folds separately-stored embedded images into the scene's `files` map, and stores native scene JSON. Export is unchanged (it writes `body` to `rel_path`, which is already a self-contained `.excalidraw`).

**Tech Stack:** React 18 + Vite 5 (client), Node 20 + Fastify 5 + better-sqlite3 (server), ESM. New deps: `@excalidraw/excalidraw` (client, lazy-loaded), `lz-string` (server, import decompression).

**Spec:** `docs/superpowers/specs/2026-12-09-excalidraw-drawings-design.md`

## Global Constraints

- Reuse the `notes` table, CRUD, tree, folders, search, import/export. **No new table; no schema migration.** FTS may index the whole drawing row for v1 (name match is what matters).
- `@excalidraw/excalidraw` **must** be code-split / lazy-loaded (`React.lazy` + dynamic `import()`), fetched only when a drawing is opened or created. The markdown-notes path must not grow.
- The Obsidian import parser detects drawings by **frontmatter** (`excalidraw-plugin` key), not by file extension.
- Decompress the Obsidian `compressed-json` Drawing block with `lz-string` `decompressFromBase64` after stripping all whitespace.
- A `.excalidraw` (scene-JSON) body skips markdown-only processing — `syncLinksTags`, `extractLinkTargets`, `makeExcerpt` — and stays out of body-scanning paths (backlinks, list excerpts).
- Raise the Fastify request body limit on the notes write route(s) so drawing saves (embedded images) are not rejected by the 1 MiB default.
- Native `.excalidraw` export only (no Obsidian `.excalidraw.md` round-trip).
- The stored empty-scene / imported scene is JSON `{type:"excalidraw", version, source, elements, appState, files}`.
- Every commit ends with:
  `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>` / `Claude-Session: https://claude.ai/code/session_011t9L79fYz9FM5oAvarbWjW`.

## Review Focus

- **Corrupt/truncated Drawing block on import** → the whole vault import must NOT abort; the file falls back to a plain note and the result reports a count. *(Test in Task 3.)*
- **Embedded image referenced by a drawing but missing from the zip** → the drawing still imports; the image element simply has no file data; no crash. *(Test in Task 3.)*
- **Large scene body (hundreds of KB)** → saving it is not rejected (body limit), and it does not slow list/backlinks (excluded from body scans). *(Tests in Task 2 and Task 4.)*
- **`[[Drawing Name]]` wikilink from a note** → resolves to the drawing and opens the canvas editor. *(Resolver test in Task 5; routing in Task 7.)*
- **Lazy Excalidraw chunk fails to load / a drawing with an unparseable body** → the editor shows a graceful fallback, never a blank white pane. *(Not unit-testable; verified by build + browser pass; guarded in Task 6.)*

---

### Task 1: `excalidraw.mjs` — pure scene + Obsidian-parser module (server)

**Files:**
- Create: `server/src/excalidraw.mjs`
- Test: `server/test/excalidraw.test.mjs`
- Modify: `server/package.json` (add `lz-string` dependency)

**Interfaces:**
- Produces:
  - `emptyScene(): string` — a minimal valid scene JSON string: `{"type":"excalidraw","version":2,"source":"debajyotisarkar.online","elements":[],"appState":{},"files":{}}`
  - `isDrawingPath(rel: string): boolean` — true iff `rel` ends `.excalidraw` (case-insensitive)
  - `drawingStem(rel: string): string` — basename of `rel` with a trailing `.excalidraw`, `.excalidraw.md`, `.md`, or `.markdown` removed
  - `toDrawingRelPath(rel: string): string` — same folder as `rel`, filename = `drawingStem(rel) + ".excalidraw"`
  - `isExcalidrawMarkdown(fm: object|null): boolean` — true iff `fm` is an object with an own `excalidraw-plugin` key
  - `parseDrawingBlock(body: string): object | null` — extract the ` ```compressed-json ` or ` ```json ` fenced block under `## Drawing`; for `compressed-json`, strip whitespace and `LZString.decompressFromBase64`; `JSON.parse`; return the scene object, or `null` if absent/undecodable/not-JSON
  - `parseEmbeddedFiles(body: string): Array<{fileId: string, link: string}>` — each line of the `## Embedded Files` section matching `^([^:\s]+):\s*\[\[([^\]]+)\]\]`
  - `injectEmbeddedFiles(scene, embedded, lookup): scene` — for each `{fileId, link}`, call `lookup(link)`; if it returns `{data: Buffer, mime: string}`, set `scene.files[fileId] = { id: fileId, mimeType: mime, dataURL: `data:${mime};base64,${data.toString('base64')}`, created: <ms> }`. Never overwrite an already-present `scene.files[fileId]`. Returns the same scene.

- [ ] **Step 1: add dependency** — in `server/`, `npm install lz-string`. Verify `server/package.json` lists it.

- [ ] **Step 2: Write failing tests** in `server/test/excalidraw.test.mjs` (node:test). Build fixtures in-test with `lz-string` so no private vault content is committed:

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import LZString from 'lz-string'
import {
  emptyScene, isDrawingPath, drawingStem, toDrawingRelPath,
  isExcalidrawMarkdown, parseDrawingBlock, parseEmbeddedFiles, injectEmbeddedFiles,
} from '../src/excalidraw.mjs'

const scene = { type: 'excalidraw', version: 2, source: 's', elements: [{ type: 'image', fileId: 'abc' }], appState: {}, files: {} }
const md = (block, lang, embedded = '') =>
  `---\nexcalidraw-plugin: parsed\ntags: [excalidraw]\n---\n# Excalidraw Data\n## Text Elements\n${embedded ? `## Embedded Files\n${embedded}\n` : ''}%%\n## Drawing\n\`\`\`${lang}\n${block}\n\`\`\`\n%%`

test('emptyScene is valid excalidraw JSON with no elements', () => {
  const s = JSON.parse(emptyScene())
  assert.equal(s.type, 'excalidraw'); assert.deepEqual(s.elements, [])
})
test('isDrawingPath / drawingStem / toDrawingRelPath', () => {
  assert.ok(isDrawingPath('a/b.excalidraw')); assert.ok(!isDrawingPath('a/b.md'))
  assert.equal(drawingStem('Dir/My Note.md'), 'My Note')
  assert.equal(drawingStem('Dir/My.excalidraw.md'), 'My')
  assert.equal(drawingStem('Dir/My.excalidraw'), 'My')
  assert.equal(toDrawingRelPath('Dir/My Note.md'), 'Dir/My Note.excalidraw')
})
test('isExcalidrawMarkdown keys on the frontmatter flag', () => {
  assert.ok(isExcalidrawMarkdown({ 'excalidraw-plugin': 'parsed' }))
  assert.ok(!isExcalidrawMarkdown({ tags: ['x'] })); assert.ok(!isExcalidrawMarkdown(null))
})
test('parseDrawingBlock decompresses compressed-json', () => {
  const body = md(LZString.compressToBase64(JSON.stringify(scene)), 'compressed-json')
  assert.deepEqual(parseDrawingBlock(body), scene)
})
test('parseDrawingBlock reads raw json', () => {
  assert.deepEqual(parseDrawingBlock(md(JSON.stringify(scene), 'json')), scene)
})
test('parseDrawingBlock returns null on a corrupt block', () => {
  assert.equal(parseDrawingBlock(md('@@not-base64@@', 'compressed-json')), null)
})
test('parseEmbeddedFiles reads fileId -> link', () => {
  const body = md(JSON.stringify(scene), 'json', 'abc: [[Pasted Image 1.png]]')
  assert.deepEqual(parseEmbeddedFiles(body), [{ fileId: 'abc', link: 'Pasted Image 1.png' }])
})
test('injectEmbeddedFiles folds a resolved image into scene.files as a dataURL', () => {
  const s = { ...scene, files: {} }
  injectEmbeddedFiles(s, [{ fileId: 'abc', link: 'x.png' }], () => ({ data: Buffer.from('hi'), mime: 'image/png' }))
  assert.equal(s.files.abc.mimeType, 'image/png')
  assert.ok(s.files.abc.dataURL.startsWith('data:image/png;base64,'))
})
test('injectEmbeddedFiles leaves files untouched when lookup misses', () => {
  const s = { ...scene, files: {} }
  injectEmbeddedFiles(s, [{ fileId: 'abc', link: 'missing.png' }], () => null)
  assert.deepEqual(s.files, {})
})
```

- [ ] **Step 3: Run tests, verify they fail** — `cd server && node --test test/excalidraw.test.mjs`. Expected: failures (module/exports missing).

- [ ] **Step 4: Implement `server/src/excalidraw.mjs`** with the Interfaces above. `parseDrawingBlock` matches the block with `/```(compressed-json|json)\r?\n([\s\S]*?)```/`; for `compressed-json`, `LZString.decompressFromBase64(block.replace(/\s/g, ''))`; wrap `JSON.parse` in try/catch returning `null`. Import `LZString from 'lz-string'`.

- [ ] **Step 5: Run tests, verify they pass** — `cd server && node --test test/excalidraw.test.mjs`. Expected: all pass.

- [ ] **Step 6: Commit.**

---

### Task 2: Extension-aware note paths + drawing create route (server)

**Files:**
- Modify: `server/src/notes.mjs` (`relPathFor`, folder-rename note loop ~line 323-326, `POST /api/notes` ~line 176-200)
- Modify: `server/src/app.mjs` (raise body limit for the notes routes — confirm where routes register)
- Test: `server/test/notes.test.mjs` (extend) and/or `server/test/folders.test.mjs`

**Interfaces:**
- Consumes: `emptyScene`, `isDrawingPath`, `toDrawingRelPath`, `drawingStem` from `./excalidraw.mjs` (Task 1).
- Produces: `relPathFor(folder, name, ext = '.md')` — appends `ext` instead of a hard-coded `.md`.

- [ ] **Step 1: Write failing tests.** Add to the notes route tests (use the existing in-memory-DB + inject harness in `server/test/notes.test.mjs`):
  - `POST /api/notes { name:'Sketch', kind:'drawing' }` → 201, `rel_path` ends `.excalidraw`, `name` === `'Sketch'`, and `JSON.parse(body).type === 'excalidraw'`.
  - `POST /api/notes { name:'Plain' }` (no kind) → `rel_path` ends `.md` (unchanged behavior).
  - Rename/move a `.excalidraw` note via `PUT /api/notes/:id` (change folder) → new `rel_path` still ends `.excalidraw`.
  - `PUT /api/folders` renaming a folder that contains a `.excalidraw` note → the moved note's `rel_path` still ends `.excalidraw` (extension preserved per-note).
  - `PUT /api/notes/:id` with a ~2 MiB `body` (`'{"big":"' + 'x'.repeat(2*1024*1024) + '"}'`) → **200, not 413**, and the body round-trips. (Pins the large-scene-save Review Focus item; fails under Fastify's default 1 MiB limit.)

- [ ] **Step 2: Run tests, verify they fail.** `cd server && node --test test/notes.test.mjs` — expected failures (kind ignored; rename forces `.md`).

- [ ] **Step 3: Implement.**
  - `relPathFor(folder, name, ext = '.md')` → `folder ? `${folder}/${name}${ext}` : `${name}${ext}``.
  - `POST /api/notes`: read `const kind = req.body?.kind`; `const ext = kind === 'drawing' ? '.excalidraw' : '.md'`; `rel_path = uniqueRelPath(db, relPathFor(folder, name, ext))`; insert `body = kind === 'drawing' ? emptyScene() : ''`. Return that body.
  - `PUT /api/notes/:id` rename branch (line ~217): derive the note's extension from its current `rel_path` (`isDrawingPath(n.rel_path) ? '.excalidraw' : '.md'`) and pass it to `relPathFor`.
  - Folder-rename note loop (line ~323-326): for each moved note row, preserve its extension — `relPathFor(f, r.name, isDrawingPath(r.rel_path) ? '.excalidraw' : '.md')`.
  - Body limit: register the notes routes (or the whole app) with a `bodyLimit` large enough for embedded-image scenes (e.g. 32 MiB) in `app.mjs`. Keep it to the notes write path; do not weaken multipart limits elsewhere.

- [ ] **Step 4: Run tests, verify they pass.** `cd server && node --test` (whole server suite — the rename change touches shared paths).

- [ ] **Step 5: Commit.**

---

### Task 3: Import classification + drawing storage (server)

**Files:**
- Modify: `server/src/import.mjs` (the entry loop ~line 155-180; add an `importDrawing` path + an embedded-file lookup built from `rawEntries`)
- Test: `server/test/import.test.mjs` (extend)

**Interfaces:**
- Consumes: `isDrawingPath`, `toDrawingRelPath`, `drawingStem`, `isExcalidrawMarkdown`, `parseDrawingBlock`, `parseEmbeddedFiles`, `injectEmbeddedFiles` (Task 1); `parseFrontmatter`, `splitFrontmatter`, `mimeFromExt`, `sanitizeRelPath` (parse.mjs).
- `result` gains a `drawings` counter (alongside `notes`/`attachments`) and may push a warning per undecodable drawing.

- [ ] **Step 1: Write failing tests.** Build synthetic zips with fflate `zipSync` (mirror the existing import tests), using `lz-string` for the compressed fixture:
  - A plain `.md` with `excalidraw-plugin` frontmatter + a `compressed-json` block → imported as a `.excalidraw` row: `rel_path` ends `.excalidraw`, `name` has no extension, `JSON.parse(body).type === 'excalidraw'`, and `result.drawings === 1`.
  - That drawing's `## Embedded Files` names `[[pic.png]]`, and the zip contains `pic.png` → the stored scene's `files[<fileId>].dataURL` is populated.
  - A native `.excalidraw` entry (raw scene JSON) → imported as a drawing unchanged (`rel_path` kept).
  - A `.md` with `excalidraw-plugin` but a **corrupt** Drawing block → imported as a plain note (not a drawing), the import still succeeds, and a warning/count records it. (Review Focus.)
  - A drawing whose embedded image is **absent** from the zip → still imported; `files` has no entry for it; no throw. (Review Focus.)
  - A normal `.md` note (no excalidraw frontmatter) → still imported as a note (regression guard).

- [ ] **Step 2: Run tests, verify they fail.** `cd server && node --test test/import.test.mjs`.

- [ ] **Step 3: Implement.**
  - Before the entry loop, build `const byBasename = new Map()` from `rawEntries`: key = lowercased basename of `sanitizeRelPath(name)`, value = `entry.data`. Define `const lookup = (link) => { const base = <lowercased basename of link, strip |alias/#sub>; const data = byBasename.get(base); return data ? { data, mime: mimeFromExt(base) } : null }`.
  - In the file branch, before the `.md` test: if `isDrawingPath(rel)` → `importDrawing(db, rel, folder, entry.data.toString('utf8-or-parse'), result)` treating the body as native scene JSON (store verbatim if it parses; else fall back to attachment).
  - For `.md`/`.markdown`: parse frontmatter; if `isExcalidrawMarkdown(parseFrontmatter(splitFrontmatter(body).frontmatter))` → `const scene = parseDrawingBlock(body)`; if `scene` → `injectEmbeddedFiles(scene, parseEmbeddedFiles(body), lookup)` then store as a drawing at `toDrawingRelPath(rel)` with `name = drawingStem(rel)`, `body = JSON.stringify(scene)`, `frontmatter = null`; **do not** call `syncLinksTags`; `result.drawings += 1`. If `scene` is `null` → fall through to `importNote` and push a warning.
  - `importDrawing(db, rel, folder, sceneJsonString, result)`: upsert-by-rel_path exactly like `importNote` (INSERT or UPDATE) but with the JSON body, `frontmatter = NULL`, and no link/tag sync; `result.drawings += 1`.
  - Add `drawings: 0` to the initial `result` object.

- [ ] **Step 4: Run tests, verify they pass.** `cd server && node --test` (whole server suite).

- [ ] **Step 5: Commit.**

---

### Task 4: Drawings skip markdown-only read paths (server)

**Files:**
- Modify: `server/src/notes.mjs` (`GET /api/notes` list ~line 160-167; `GET /api/search` ~line 247; `backlinksFor` ~line 115-120)
- Test: `server/test/notes.test.mjs` / `server/test/search.test.mjs` (extend)

**Interfaces:**
- Consumes: `isDrawingPath` (Task 1).

- [ ] **Step 1: Write failing tests.**
  - `GET /api/notes` including a `.excalidraw` row → that row's `excerpt` is `''` (not a slice of JSON).
  - `backlinksFor` over a vault containing a large drawing → still returns correct backlinks (behavior guard; assert a note linking to a target resolves while a drawing is present and its body is never excerpted). A lighter assertion: a `.excalidraw` row contributes no excerpt and does not break backlinks.
  - **`PUT /api/notes/:id` on a `.excalidraw` row whose JSON body contains text like `[[Fake]]` and `#notatag` → no `links` or `tags` rows are created for it** (i.e. `syncLinksTags` is skipped for drawing bodies). Contrast: the same `PUT` on a `.md` note WITH those tokens DOES create link/tag rows (regression guard).

- [ ] **Step 2: Run tests, verify they fail.**

- [ ] **Step 3: Implement.**
  - List + search mapping: `excerpt: isDrawingPath(r.rel_path) ? '' : makeExcerpt(r.body)`.
  - `backlinksFor`: when building the per-note `aliases`, skip `frontmatterMeta` for drawing rows (`isDrawingPath(n.rel_path) ? [] : frontmatterMeta(n.body).aliases`) so their large JSON bodies are never parsed. Drawings remain in the index (so they stay valid link targets) but contribute no aliases.
  - `PUT /api/notes/:id` write path: guard the `if (bodyGiven) syncLinksTags(...)` call so it is skipped for drawing rows — `if (bodyGiven && !isDrawingPath(rel_path)) syncLinksTags(db, n.id, body)`. A drawing's JSON body must never populate `links`/`tags`. (Added per the Global Constraint; surfaced by the Task 2 review.)

- [ ] **Step 4: Run tests, verify they pass.** `cd server && node --test`.

- [ ] **Step 5: Commit.**

---

### Task 5: Extension-aware link resolution (server + client mirror)

**Files:**
- Modify: `server/src/resolve.mjs` (`resolveLink` path-qualified branch ~line 67-79; `noteForms` ~line 62-65)
- Modify: `src/notes/resolve.js` (the character-identical mirror — same edit)
- Test: `server/test/resolve.test.mjs` (extend) and `src/notes/resolve.test.js` (extend, or create if absent)

**Interfaces:**
- Produces: `resolveLink` resolves path-qualified and extension-qualified targets for `.md`, `.markdown`, and `.excalidraw` notes. Bare-name resolution is unchanged (already extension-agnostic via `note.name`).

- [ ] **Step 1: Write failing tests** (both suites, identical cases). With a note index containing a drawing `{ id:'d1', name:'Diagram', rel_path:'Dir/Diagram.excalidraw', folder:'Dir' }`:
  - `resolveLink('Diagram', 'x.md', index) === 'd1'` (bare name — already works; regression guard).
  - `resolveLink('Dir/Diagram', 'x.md', index) === 'd1'` (path-qualified, no extension).
  - `resolveLink('Dir/Diagram.excalidraw', 'x.md', index) === 'd1'` (explicit extension).
  - Existing `.md` resolution cases still pass (regression).

- [ ] **Step 2: Run tests, verify they fail.** `cd server && node --test test/resolve.test.mjs` and `node --test src/notes/resolve.test.js`.

- [ ] **Step 3: Implement (identical edit in both files).** Introduce `const NOTE_EXT = /\.(md|markdown|excalidraw)$/`. In `resolveLink`: change the path-qualified condition to `t.includes('/') || NOTE_EXT.test(t)`; set `const tt = t.replace(NOTE_EXT, '')`; change the forms function to `(r) => [lc(r).replace(NOTE_EXT, '')]`. Keep `noteForms` consistent if it is used elsewhere. **The two files must stay character-identical in this region.**

- [ ] **Step 4: Run tests, verify they pass** (both suites). Then `cd server && node --test` and `node --test src/notes/*.test.js`.

- [ ] **Step 5: Commit.**

---

### Task 6: DrawingEditor component + Excalidraw dependency (client)

**Files:**
- Create: `src/notes/DrawingEditor.jsx`
- Create: `src/notes/drawing.js` (pure helpers) + `src/notes/drawing.test.js`
- Modify: `package.json` (add `@excalidraw/excalidraw`), `vite.config.js` if the library needs asset/CSS config
- Modify: `src/notes/notes.css` (canvas container sizing)

**Interfaces:**
- Produces:
  - `src/notes/drawing.js`: `isDrawingPath(rel): boolean` (client mirror of the server helper — ends `.excalidraw`); `sceneFromBody(body): object` (parse body JSON; return a valid empty scene object when body is empty/invalid).
  - `DrawingEditor` props: `{ draft, onChange, onBack, saving, onDelete }`. It renders the Excalidraw canvas from `sceneFromBody(draft.body)` and, on canvas change (debounced), calls `onChange({ body: <serialized scene JSON string> })`.

- [ ] **Step 1: add dependency** — repo root `npm install @excalidraw/excalidraw` (pin a React-18-compatible version; confirm against `react@18`). Import its stylesheet where the component is defined.

- [ ] **Step 2: Write failing tests** for `src/notes/drawing.js` (node:test):
  - `isDrawingPath('a/b.excalidraw')` true; `isDrawingPath('a/b.md')` false.
  - `sceneFromBody('')` → object with `type:'excalidraw'` and `elements` an array.
  - `sceneFromBody('{bad json')` → same safe empty scene (no throw).
  - `sceneFromBody(JSON.stringify({type:'excalidraw',version:2,elements:[{type:'rectangle'}],appState:{},files:{}}))` → `elements.length === 1`.

- [ ] **Step 3: Run tests, verify they fail.** `node --test src/notes/drawing.test.js`.

- [ ] **Step 4: Implement `drawing.js`**, then **`DrawingEditor.jsx`**:
  - `DrawingEditor` lazy-loads the library: `const Excalidraw = React.lazy(() => import('@excalidraw/excalidraw').then(m => ({ default: m.Excalidraw })))`, wrapped in `<Suspense fallback={…}>`. The library and its CSS must land in a separate Vite chunk (verify in Step 5 build output).
  - `initialData={{ elements: scene.elements, appState: scene.appState, files: scene.files }}` from `sceneFromBody(draft.body)`.
  - `onChange={(elements, appState, files)}` → debounced (~800 ms, matching notes autosave) → serialize to a scene JSON string (library `serializeAsJSON(elements, appState, files, 'local')` or equivalent) → `onChange({ body })`.
  - Reuse the editor chrome pattern: a header with the `‹ Notes` back button (`onBack`), the save-state indicator (`saving`), and Delete (`onDelete`) — consistent with `Editor.jsx`.
  - Guard: if the lazy import rejects, render a plain message with a retry, never a blank pane (Review Focus).

- [ ] **Step 5: Verify.** `node --test src/notes/drawing.test.js` passes; `npm run build` succeeds **and** emits a separate chunk for `@excalidraw/excalidraw` (the main `index-*.js` must not balloon — confirm in the build output that excalidraw is its own asset).

- [ ] **Step 6: Commit.**

---

### Task 7: Wire drawings into the app UI (client)

**Files:**
- Modify: `src/notes/NotesApp.jsx` (route to `DrawingEditor`; `newDrawing`; guard `previewHtml`; `treeActions.createDrawing`)
- Modify: `src/notes/api.js` (`createNote` accepts `kind`)
- Modify: `src/notes/NoteList.jsx` (a "+ Draw" action beside "+ New"), `src/notes/FolderTree.jsx` ("+ Draw" toolbar button; `kind:'drawing'` create flow; drawing glyph)
- Modify: `src/notes/notes.css` (drawing glyph / canvas fit)

**Interfaces:**
- Consumes: `DrawingEditor`, `isDrawingPath`, `sceneFromBody` (Task 6).

- [ ] **Step 1: `api.createNote`** — `createNote: ({ name, folder = '', kind }) => req('/notes', { method:'POST', body: { name, folder, kind } })` (kind omitted ⇒ note).

- [ ] **Step 2: NotesApp routing + creation.**
  - `const isDrawing = active && isDrawingPath(active.rel_path)`. In the render, `active ? (isDrawing ? <DrawingEditor … /> : <Editor … />)`. `DrawingEditor` gets `draft`, `onChange`, `onBack`, `onDelete`, `saving`.
  - Guard `previewHtml`: skip `renderMarkdown` when `isDrawing` (return `''`) so a large scene body is never markdown-rendered.
  - `newDrawing = useCallback(…)` mirroring `newNote` but `api.createNote({ name:'Untitled', folder:'', kind:'drawing' })`.
  - `treeActions.createDrawing = async (folder, name) => { const n = await mutate(() => api.createNote({ name, folder, kind:'drawing' })); openNote(n.id) }`.

- [ ] **Step 3: Affordances + glyph.**
  - `NoteList`: add an `onNewDrawing` prop and a small "+ Draw" button beside "+ New" (pass `newDrawing` from NotesApp).
  - `FolderTree`: add a "+ Draw" toolbar button → `setCreating({ kind:'drawing', parent: selected })`; extend `submitCreate` so `kind==='drawing'` calls `actions.createDrawing(parent, clean)`; extend `CreateRow` for the drawing kind (placeholder "Drawing name"). In `renderNode`, pick a distinct `ft-glyph` for a note whose `node.rel_path` matches `isDrawingPath` (e.g. `✎`).
  - CSS: style the drawing glyph; ensure the Excalidraw canvas container fills the editor pane (height/min-height) and works within the mobile master-detail layout.

- [ ] **Step 4: Verify.** `node --test src/notes/*.test.js` (all green); `npm run build` succeeds. Then a browser pass (dev server): create a drawing, draw something, confirm it autosaves and reopens; import a small synthetic Obsidian drawing zip and confirm it renders (including an embedded image); open a drawing via a `[[wikilink]]`; confirm the markdown-notes path is unaffected.

- [ ] **Step 5: Commit.**

---

## Notes for execution

- **Testability boundary:** server logic and the pure client helpers are fully unit-tested (TDD). `DrawingEditor.jsx` (React + canvas) and the Vite asset wiring are not unit-testable here — the client test runner is `node --test` over plain modules, with no DOM. They are verified by a clean build (with a separate excalidraw chunk) plus the Task 7 browser pass. The final whole-branch review should weigh the integration points in Review Focus.
- **No server test script glob gotcha:** server tests live in `server/test/` and run via `cd server && npm test` (`node --test`). Client tests run via `node --test src/notes/*.test.js` from the repo root.
- **Export** needs no task: `exportVault` already writes `body` to `rel_path`, so a `.excalidraw` row exports as a self-contained native file.
