# Excalidraw Drawings in the Notes Vault — Design

**Status:** awaiting approval
**Date:** 2026-12-09

## Intent / Why

The `/notes` app is an Obsidian-style markdown vault. The owner keeps hand-drawn
diagrams in Obsidian as Excalidraw drawings — annotated photos of valve/vacuum
systems, architecture sketches, data-flow diagrams. Today those drawings have no
home in this app: they can't be created, edited, organized, or imported. This
feature makes drawings first-class vault items alongside notes, and brings the
owner's existing Obsidian Excalidraw drawings in on import, rendered faithfully.
It closes the main gap between this app and the owner's Obsidian workflow for
visual thinking.

## Goals

- A drawing is a vault item like a note: lives in a folder, shows in the tree,
  can be renamed / moved / deleted, is found by name in search, and travels with
  the vault on import **and** export.
- "New drawing" opens a blank Excalidraw canvas.
- Opening a drawing opens an Excalidraw canvas; edits autosave the way note edits
  already do.
- Importing an Obsidian vault brings in existing Excalidraw drawings — both plain
  `.md` files carrying excalidraw frontmatter **and** native `.excalidraw` files —
  rendered faithfully, including embedded images that Obsidian stored as separate
  vault attachments.
- `[[Drawing Name]]` wikilinks resolve to a drawing and open it, same as note
  links.
- The markdown-notes experience stays as light and fast as it is today — no
  bundle bloat on the common path.

## Non-goals (v1)

- Embedding a drawing *inside* a markdown note's preview (`![[sketch]]` rendering
  an inline canvas or image). Natural follow-up.
- Full Obsidian-markdown round-trip export — regenerating the `# Text Elements`
  section, block references, and the `excalidraw-plugin` wrapper. v1 exports
  native `.excalidraw`.
- Real-time or multi-user collaboration on a drawing.
- Rendering drawings to PNG/SVG for external use.

## Anti-goals (a failure even if it technically works)

- Noticeably slowing or bloating the markdown-notes path (the common case) in
  order to support drawings (the occasional case).
- Importing a drawing that silently loses its embedded images or elements. A
  blank or broken canvas is worse than a clear "couldn't import this one" count.
- A second, parallel storage / CRUD / tree system for drawings that drifts away
  from how notes work.

## Constraints

- Frontend: React 18 + Vite 5. Backend: Node 20 + Fastify 5 + better-sqlite3. ESM
  throughout.
- Reuse the existing notes data model (the `notes` table), CRUD routes, tree,
  folders, search, and import/export. **No parallel drawings table.**
- Single-user, auth-gated, local-first. Same security model as notes; the same
  DOMPurify / input-handling discipline applies to any drawing-derived HTML.
- `@excalidraw/excalidraw` (~1.5–2 MB) **must** be code-split / lazy-loaded so it
  is fetched only when a drawing is opened or created.
- The Obsidian import parser detects drawings by **frontmatter** (`excalidraw-plugin`
  key), not by file extension — the owner's real files are plain `.md`.
- Decompression of the Obsidian `compressed-json` Drawing block uses `lz-string`'s
  `decompressFromBase64` after stripping all whitespace. Verified against the
  owner's real files (plugin versions 2.23.12 / 2.24.2): each produced a valid
  scene (`type:"excalidraw"`, version 2).
- Commit attribution footer required on every commit.

## Approaches considered

**1. Drawings as vault items in native Excalidraw JSON — CHOSEN.**
A drawing is a `notes`-table row whose `rel_path` ends `.excalidraw`; its `body`
is the Excalidraw scene JSON. The app picks the editor by extension. All notes
machinery (CRUD, tree, folders, search, import/export, wikilinks) is reused.
Import converts Obsidian drawings into native scene JSON once.
*Trade-off:* stored drawings drop the Obsidian-specific markdown wrapper (text
elements section, block refs), so a re-export is native `.excalidraw`, not
`.excalidraw.md`.

**2. Dedicated drawings table + routes.** Rejected: duplicates CRUD, tree,
folders, import/export, and search, and will drift out of step with notes, for no
benefit — a drawing maps cleanly onto a note row.

**3. Store the original Obsidian `.md` wrapper verbatim, parse on every open.**
Rejected: forces the client to carry `lz-string` and wrapper (de)serialization,
complicates autosave (round-tripping the wrapper on every save), and couples
storage to a specific plugin version. Converting to native scene JSON once, at
import, is simpler and faster.

## The decided design

### Data model / discriminator
- A drawing is a `notes` row. The `rel_path` extension `.excalidraw` is the
  discriminator; `body` holds the scene JSON
  (`{type:"excalidraw", version, source, elements, appState, files}`). **No schema
  change.**
- The client chooses canvas-vs-markdown editor by whether `rel_path` ends
  `.excalidraw`.

### Editor (client)
- A `DrawingEditor` component wrapping `@excalidraw/excalidraw`, loaded with
  `React.lazy` + dynamic `import()` so it becomes its own Vite chunk, fetched only
  when a drawing opens or is created. A small Suspense fallback ("Loading
  canvas…").
- On open: parse `body` → `initialData={{ elements, appState, files }}`. An empty
  or unparseable body yields an empty scene (new drawing).
- On change: Excalidraw `onChange(elements, appState, files)` → debounced
  serialize to scene JSON → fed through the existing autosave path
  (`onChange({ body })`), so drawings save exactly like notes. Debounce tuned for
  the larger payloads a scene produces.
- `NotesApp` routes a drawing to `DrawingEditor` instead of `Editor`. The mobile
  back button and the save-state indicator still apply.

### New drawing UX
- A "New drawing" action beside "New note" in the sidebar head. Creates a `notes`
  row with `name + ".excalidraw"` rel_path in the selected folder, body = a
  minimal empty Excalidraw scene, then opens it in `DrawingEditor`.
- Drawings get a distinct icon in the tree and list, separate from notes and
  folders.

### Import (server — the main new server logic)
- Extend `importVault` to classify a zip entry as a DRAWING when either:
  (a) its path ends `.excalidraw` (native scene JSON), or
  (b) it is a `.md` / `.markdown` whose frontmatter contains an `excalidraw-plugin`
  key.
- For (b): extract the `## Drawing` fenced block; if the fence language is
  `compressed-json`, strip whitespace and `lz-string` `decompressFromBase64`; if
  `json`, use the raw block. Parse to the scene object.
- **Embedded-image resolution.** Parse the `## Embedded Files` section
  (`<fileId>: [[<vault link>]]`). For each entry, resolve `<link>` to the matching
  attachment entry in the same zip (reusing the existing basename/path resolver),
  read its bytes, build a data URL with the correct mime type, and inject
  `scene.files[fileId] = { id, mimeType, dataURL, created }`. If `scene.files` is
  already populated (inline images), keep it. This makes the stored drawing
  self-contained. *(Verified necessity: the owner's `VF2642 Annotation` has an
  `image` element but an empty `files` map — the photo is a separate
  `[[Pasted Image …png]]` vault attachment.)*
- Store the resulting scene JSON as a `.excalidraw` drawing row: name = source
  filename without extension; `rel_path = <folder>/<name>.excalidraw`.
- The referenced Pasted-Image attachments still import as ordinary attachments
  too (they are vault files); folding a copy into `scene.files` does not remove
  them from the vault.
- **Robustness.** A drawing whose Drawing block is missing or undecodable is
  imported as a plain note (its raw markdown) rather than aborting the whole
  import; the import result surfaces a count of drawings it could not decode.

### Export (server)
- Drawings export as native `.excalidraw` files (the body JSON) at their
  `rel_path`. Because embedded images were folded into `scene.files` at import,
  the exported file is self-contained and opens on excalidraw.com and in Obsidian
  (which still reads native `.excalidraw`).

### Link resolution
- A drawing is a `notes` row, so it is already in the note index: `[[Drawing Name]]`
  wikilinks resolve and clicking opens it (routed to `DrawingEditor`). No work
  beyond the editor routing. `![[drawing]]` inline embedding is out of v1.

### Dependencies
- `@excalidraw/excalidraw` — new **client** dependency, lazy-loaded.
- `lz-string` (~3 KB) — new **server** dependency (import decompression runs
  server-side). The client does not need it; it stores and reads native scene
  JSON.

### Integration notes (settled — surfaced by a builder review of this spec against the code)

These are concrete touch-points in the existing code. They have obvious defaults
and change nothing the owner decided; recorded so the plan captures them.

- **Extension-awareness.** `relPathFor` and the folder-rename path in
  `server/src/notes.mjs`, and the note-index key forms in `src/notes/resolve.js`
  and `server/src/resolve.mjs`, all assume `.md`. Make them extension-aware so a
  `.excalidraw` row gets a correct rel_path, renames, and resolves as a wikilink
  target.
- **Create type.** `POST /notes` gains a way to say "drawing" (a `kind` or `ext`
  parameter) so "New drawing" creates a `.excalidraw` row with the empty-scene
  body.
- **Request body limit.** A scene with embedded images exceeds Fastify's default
  1 MiB body limit; raise the limit on the notes write routes so drawing saves
  are not rejected.
- **Skip markdown-only processing for scene bodies.** A `.excalidraw` body is JSON,
  so skip `syncLinksTags`, `extractLinkTargets`, and `makeExcerpt` for it — they
  would index junk `[[` / `#` text found inside the JSON.
- **Keep drawings out of body-scanning paths.** Backlinks and any listing that
  reads every note body should exclude drawings, so large scene bodies do not slow
  those reads.
- **Import name.** A `.excalidraw.md` source has both extensions stripped so the
  drawing's name is `X`, not `X.excalidraw`.

## What's left to the builder

- The exact `@excalidraw/excalidraw` version compatible with React 18, and the
  Vite config for its CSS / fonts / assets (recent versions self-bundle; confirm,
  otherwise set `window.EXCALIDRAW_ASSET_PATH`).
- The precise serialize call and debounce interval for drawing autosave.
- The empty-scene template for a new drawing.
- The drawing icon glyph, consistent with existing note/folder iconography.
- FTS handling for drawing bodies: index by name only if that is a small change;
  indexing the whole row is acceptable for v1 — name match is what matters.
- The exact fallback for an undecodable imported drawing (do not abort the
  transaction for one bad file).

## Decision surfaced to the owner (my recommended default)

- **Export format = native `.excalidraw`**, not an Obsidian `.excalidraw.md`
  round-trip. Recommended because the full Obsidian-markdown round-trip
  (regenerating the text-elements section and block refs) is a large fidelity
  effort for v1, and native `.excalidraw` still opens in Obsidian. Override if a
  true Obsidian round-trip is required.
