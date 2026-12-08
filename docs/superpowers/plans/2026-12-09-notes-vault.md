# Notes Vault (folders + Obsidian import/export) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the flat notes app into an Obsidian-style vault — folders/subfolders, attachments, frontmatter, path-aware links in both wiki and Markdown syntax — with full-fidelity `.zip` import of an existing Obsidian vault and lossless export of a note, a folder, or the whole vault.

**Architecture:** Keep the Fastify 5 + better-sqlite3 backend and the React/Vite SPA. Notes become path-identified (`rel_path`, filename = name). Attachments are stored content-addressed on disk under the DB's data dir and served auth-gated. Import/export use pure-JS `fflate`. Link resolution is dynamic and path-aware, with a server resolver and a mirrored client resolver.

**Tech Stack:** Node 20, Fastify 5, better-sqlite3 11, `@node-rs/argon2` (existing); new pure-JS deps `fflate`, `@fastify/multipart`, `js-yaml`; frontend React 18, react-router 7, markdown-it, isomorphic-dompurify. Tests via `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-08-notes-vault-folders-import-export-design.md`

## Global Constraints

- **New deps are pure-JS only** (no native build): `fflate`, `@fastify/multipart`, `js-yaml`.
- **All new routes are registered inside the encapsulated `notesRoutes`** (guarded by `fastify.requireAuth`). Nothing vault-related — attachments included — is reachable without the JWT cookie.
- **Filename IS the name.** No separate `title`. `name` = filename without `.md`; `rel_path = folder ? folder+'/'+name+'.md' : name+'.md'`. Rename/move recompute `rel_path`.
- **Frontmatter is kept byte-verbatim in `body`.** The parsed copy is a convenience; the body is the round-trip source of truth.
- **Data lives under the DB dir:** `dataDir = dirname(dbPath)`, `attachDir = dataDir+'/attachments'`, `tmpDir = dataDir+'/tmp'`. Tests pass an explicit temp dir. Never `/tmp`.
- **Path safety everywhere:** every vault-relative path passes `sanitizeRelPath`; reject `..`, absolute, drive letters, NUL, leading `/`. Never read/write outside the store.
- **Blob GC is refcount-by-sha256:** delete a blob only when no `attachments` row references its `sha256`.
- **Attachment serving:** always `X-Content-Type-Options: nosniff`; images inline; SVG and all non-image types forced to `Content-Disposition: attachment` + `Content-Security-Policy: default-src 'none'; sandbox;`.
- **Preserve v1 behavior** (search, tags, backlinks, autosave). Migration must not lose existing notes.
- **Fastify encapsulation:** `authPlugin` stays `fastify-plugin`-wrapped; `notesRoutes` stays encapsulated.
- **Styling:** control-surface design system (graphite `#0F1115`, amber `#F2A341`, cyan `#53C6E6`; Space Grotesk / IBM Plex Sans / IBM Plex Mono).
- **Test commands:** backend `cd server && node --test`; frontend `node --test src/notes/` (root `npm test` added in Task 8).

## Review Focus

Inputs most likely to bite (each has a test in its owning task; the final reviewer verifies them end-to-end):

- **Zip-slip** — an entry like `../../etc/x`, `/abs/x`, `C:\x`, or with a NUL must never write outside the vault. (Task 1 unit + Task 6 integration.)
- **Zip-bomb** — a small archive that decompresses huge must abort at a cap, not OOM the 950 MB box. (Task 6.)
- **Attachment XSS** — a `.svg`/`.html` attachment must be served as a sandboxed download, never inline. (Task 5.)
- **Ambiguous link resolution** — the same name in two folders must resolve by the stated tie-break (same-folder → shallowest → lexicographic), deterministically. (Task 2.)
- **v1 migration fidelity** — an existing v1 DB must come through with valid `rel_path`s, `name` replacing `title`, FTS still matching name+body, existing routes/tests green. (Task 3.)
- **Folder-scope round-trip** — exporting a folder whose notes embed an image kept in a root `Attachments/` folder must include that image. (Task 7.)

---

## Task 1: Pure parse helpers (frontmatter, path safety, mime, link targets)

**Files:**
- Modify: `server/src/parse.mjs`
- Test: `server/test/parse.test.mjs` (extend)

**Interfaces:**
- Produces:
  - `splitFrontmatter(body) -> { frontmatter: string|null, rest: string }` (leading `---\n…\n---\n` only).
  - `parseFrontmatter(fm) -> object|null` (js-yaml safe-load; null on error/empty).
  - `frontmatterMeta(body) -> { aliases: string[], tags: string[] }`.
  - `sanitizeRelPath(p) -> string|null` (POSIX; reject `..`/absolute/drive/NUL/leading-slash; else null).
  - `mimeFromExt(name) -> string`; `isImageMime(mime) -> boolean`.
  - `extractLinkTargets(body) -> string[]` (wiki `[[t]]` + relative Markdown `[..](t)`/`![..](t)`; alias/subpath stripped; absolute `http(s):`/`mailto:`/`#` excluded; deduped).
  - Keep `extractWikilinks`, `extractTags`, `makeExcerpt` working.

- [ ] **Step 1: Write failing tests** (one behavior each): frontmatter present/absent/malformed; `frontmatterMeta` reads `aliases`+`tags` (scalar or list); `sanitizeRelPath` accepts `a/b.md`, returns `null` for `../x`, `/x`, `C:\x`, `a/../../b`, `a\0b`; `mimeFromExt('x.png')==='image/png'` and a default for `x.bin`; `extractLinkTargets` returns wiki + relative md, skips `https://…`.
- [ ] **Step 2: Run, verify fail.** `cd server && node --test test/parse.test.mjs` → FAIL.
- [ ] **Step 3: Install `js-yaml`** (`cd server && npm install js-yaml`) and implement the helpers. `sanitizeRelPath` uses POSIX logic on a split copy, independent of host OS.
- [ ] **Step 4: Run, verify pass.** `test/parse.test.mjs` PASS; `cd server && node --test` PASS.
- [ ] **Step 5: Commit** — `feat(notes): frontmatter, path-safety, mime, link-target helpers`.

## Task 2: Path-aware link resolver

**Files:**
- Create: `server/src/resolve.mjs`
- Test: `server/test/resolve.test.mjs`

**Interfaces:**
- Consumes: note rows `{id, name, rel_path, folder, aliases?}`.
- Produces: `buildNoteIndex(notes) -> index`; `resolveLink(target, fromPath, index) -> noteId | null` (strip `|alias`/`#sub`; path-qualified when it contains `/` or ends `.md`; bare name via name+aliases; tie-break **same folder as fromPath → shallowest rel_path → lexicographically smallest**).

- [ ] **Step 1: Write failing tests:** bare unique; bare miss → null; path-qualified `Folder/Note`; alias hit; `Note#heading`/`Note|alias` strip; **ambiguous** `[[Meeting]]` from `A/x.md` with `A/Meeting.md`+`B/Meeting.md` → `A/Meeting.md`; from `C/x.md` → shallowest/lexicographic.
- [ ] **Step 2: Run, verify fail.** `cd server && node --test test/resolve.test.mjs` → FAIL.
- [ ] **Step 3: Implement** `resolve.mjs`.
- [ ] **Step 4: Run, verify pass.** test file PASS; `cd server && node --test` PASS.
- [ ] **Step 5: Commit** — `feat(notes): path-aware wikilink resolver`.

## Task 3: Migrate schema to the vault model & port existing routes

Moves the whole app onto the new schema with **equivalent v1 behavior** (plus notes can now carry a folder). No new UI/features yet — that keeps this a clean, reviewable, green-suite step.

**Files:**
- Modify: `server/src/db.mjs`, `server/src/notes.mjs`, `server/src/app.mjs` (pass `dataDir`)
- Test: `server/test/db.test.mjs` (extend), `server/test/notes.test.mjs` & `server/test/app.test.mjs` (update `title`→`name`)

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces: versioned `migrate(db)` → `notes(id, name, folder, rel_path UNIQUE, body, frontmatter, created_at, updated_at)` (no `title`); `folders(id, path UNIQUE, created_at, updated_at)`; `attachments(id, rel_path UNIQUE, name, folder, mime, size, sha256, created_at, updated_at)`; `links(source_id, target_raw, target_name)`; `notes_fts(name, body)` external-content + rebuilt `notes_ai/ad/au`; `config['schema_version']='2'`. Ported `notesRoutes`: `GET /api/notes`/`:id` return `name/folder/rel_path` + name-based `backlinks` (via `resolveLink`); `POST /api/notes {name?, folder?}` (default root, `rel_path` computed, `ensureFolder(db,folder)`); `PUT /api/notes/:id {name?, body?, folder?}` (name/folder change → recompute `rel_path`); `DELETE`; `GET /api/search`/`/api/tags` (search now selects `name`). `syncLinksTags` uses `extractLinkTargets` + `frontmatterMeta`. Helpers `relPathFor(folder,name)`, `ensureFolder(db,path)`, `uniqueRelPath(db,base)`.

- [ ] **Step 1: Write failing tests.** db: `migrate` on a hand-built v1 DB (old `notes(id,title,body,…)` + old FTS + a note `Zebra`) → `name='Zebra'`, `rel_path='Zebra.md'`, `notes_fts MATCH 'Zebra'` hits; idempotent. notes: update existing cases to `name`; add `POST {folder:'Projects'}` → `rel_path='Projects/x.md'`; rename via `PUT {name}` → `rel_path` changes; move via `PUT {folder}` → `rel_path` changes and a `[[name]]` backlink still resolves.
- [ ] **Step 2: Run, verify fail.** `cd server && node --test test/db.test.mjs test/notes.test.mjs` → FAIL.
- [ ] **Step 3: Implement.** Versioned `migrate`: baseline = v1 block; step 2 (in one transaction) adds note columns + backfills (`name=title`, `folder=''`, `rel_path=uniqueRelPath(sanitize(name)+'.md')`), creates `folders`/`attachments`, reworks `links` (new table, copy `target_title`→`target_raw` + lower(name)→`target_name`, swap in), rebuilds `notes_fts`+triggers to `(name,body)` then **drops `title` after the rebuild**, sets `schema_version`. Rewrite `notes.mjs` to the name-model; thread `opts.dataDir` from `buildApp` (default `dirname(dbPath)`).
- [ ] **Step 4: Run, verify pass.** those files PASS; `cd server && node --test` (whole suite incl. app/auth/search) PASS.
- [ ] **Step 5: Commit** — `feat(notes): migrate to vault schema and port notes routes to filename model`.

## Task 4: Content-addressed attachment store

**Files:**
- Create: `server/src/attachments.mjs`
- Test: `server/test/attachments.test.mjs`

**Interfaces:**
- Produces: `sha256(buf)`; `blobPath(dir,sha)` (`dir/<sha[0:2]>/<sha>`); `writeBlob(dir,buf) -> sha` (write iff absent); `readBlob(dir,sha)`; `gcIfOrphan(db,dir,sha)` (delete file iff no `attachments` row has `sha`); `upsertAttachment(db,dir,relPath,buf) -> {id,sha256,replacedSha|null}`; `deleteAttachmentsUnder(db,dir,prefix)` (delete rows at `prefix` or under `prefix+'/'`, GC each freed sha).

- [ ] **Step 1: Write failing tests** (temp dir + migrated `:memory:` db): `writeBlob` dedupes (same buf → one file, same sha); `upsertAttachment` creates row+blob; overwriting a rel_path with new content changes sha and, after `gcIfOrphan(old)`, removes the old blob; a sha shared by two rel_paths survives deleting one row, removed when the last goes.
- [ ] **Step 2: Run, verify fail.** `cd server && node --test test/attachments.test.mjs` → FAIL.
- [ ] **Step 3: Implement** (node:crypto, node:fs).
- [ ] **Step 4: Run, verify pass.** test file PASS; whole server suite PASS.
- [ ] **Step 5: Commit** — `feat(notes): content-addressed attachment store with refcount GC`.

## Task 5: Attachment serving route + folder tree & folder ops

**Files:**
- Modify: `server/src/notes.mjs`
- Test: `server/test/attachments-route.test.mjs` (new), `server/test/folders.test.mjs` (new)

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces: `GET /api/attachments/by-path/*` (headers per Global Constraints; 404 missing, 400 bad path, 401 unauth); `GET /api/tree` (folders + notes: `{id,name,folder,rel_path,updated_at}`); `POST /api/folders {path}`; `PUT /api/folders {from,to}` (cascade child note+attachment `rel_path`s and `folders.path`); `DELETE /api/folders?path=` (recursive: delete child notes, `deleteAttachmentsUnder`, folder rows).

- [ ] **Step 1: Write failing tests.** serving: seed image row + `.svg` row + blobs → PNG 200 inline + `nosniff`, no attachment disposition; SVG 200 + `Content-Disposition: attachment` + CSP sandbox; missing → 404; no cookie → 401. folders: `POST` then `GET /api/tree` shows empty folder; rename folder cascades child `rel_path`s; `DELETE` recursive removes child notes + attachments (assert blob GC'd); tree nests correctly.
- [ ] **Step 2: Run, verify fail.** `cd server && node --test test/attachments-route.test.mjs test/folders.test.mjs` → FAIL.
- [ ] **Step 3: Implement** the routes.
- [ ] **Step 4: Run, verify pass.** those files PASS; whole server suite PASS.
- [ ] **Step 5: Commit** — `feat(notes): attachment serving, folder tree and folder operations`.

## Task 6: Import pipeline (`.zip` → vault)

**Files:**
- Create: `server/src/import.mjs`
- Modify: `server/src/notes.mjs` (route), `server/src/app.mjs` (register `@fastify/multipart`)
- Test: `server/test/import.test.mjs` (new)

**Interfaces:**
- Consumes: Tasks 1–4, `fflate`.
- Produces: `importVault(db, dataDir, zipBuf, mode) -> { notes, attachments, folders, skipped, warnings }` (`mode`=`'merge'|'replace'`); `POST /api/import` (multipart `file`+`mode`, default `merge`). Caps `MAX_ENTRIES`, `MAX_TOTAL_UNCOMPRESSED` (abort over cap). One SQLite transaction; upload buffered under `tmpDir`; cleanup in `finally`. Skip `.obsidian/`, `.trash/`, dot-entries. `.md`/`.markdown` → note (body verbatim, frontmatter parsed, links/tags synced); other → attachment (sha256, blob, metadata, `mimeFromExt`). Every dir → `folders` row. `replace` wipes rows + GCs first; `merge` upserts by rel_path (GC replaced blobs; overwrites in `warnings`).

- [ ] **Step 1: Write failing tests** (build fixture zips with `fflate.zipSync`): vault with `A/note.md` (frontmatter + `![[img.png]]`), `Attachments/img.png`, `.obsidian/app.json`, empty `Empty/` → 1 note, 1 attachment, `Empty` folder present, `.obsidian` skipped, note body byte-equal to input; entry `../evil.md` → rejected/skipped, nothing outside vault; an archive whose uncompressed size exceeds cap → aborts; `replace` wipes prior notes; `merge` overwrites same rel_path and GCs orphaned old blob.
- [ ] **Step 2: Run, verify fail.** `cd server && node --test test/import.test.mjs` → FAIL.
- [ ] **Step 3: Install `fflate`, `@fastify/multipart`** (`cd server && npm install fflate @fastify/multipart`); implement `import.mjs` + route; register multipart with a file-size limit.
- [ ] **Step 4: Run, verify pass.** test file PASS; whole server suite PASS.
- [ ] **Step 5: Commit** — `feat(notes): zip vault import (merge/replace) with zip-slip & bomb guards`.

## Task 7: Export pipeline (note / folder / vault → `.zip`)

**Files:**
- Create: `server/src/export.mjs`
- Modify: `server/src/notes.mjs` (route)
- Test: `server/test/export.test.mjs` (new)

**Interfaces:**
- Consumes: Tasks 1–4, `fflate`, `resolve`.
- Produces: `exportVault(db, dataDir, sel) -> Buffer`, `sel`=`{scope:'vault'} | {scope:'folder',path} | {scope:'note',id}`. Selected notes written verbatim at `rel_path`; attachments = union of (every embed in selected notes resolved to an attachment, wherever it lives) + (folder/vault scope: attachments under the path). `GET /api/export?scope=&folder=&note=` → `application/zip` + `Content-Disposition: attachment; filename="<name>.zip"|"<folder>.zip"|"vault-YYYY-MM-DD.zip"`.

- [ ] **Step 1: Write failing tests:** **vault round-trip** — import fixture → export vault → re-import to a fresh DB → note bodies + attachment shas equal; **folder scope** — note in `Projects/` embeds `Attachments/img.png`; `folder=Projects` export contains `Projects/note.md` **and** `Attachments/img.png`; **single note**; filename header correct.
- [ ] **Step 2: Run, verify fail.** `cd server && node --test test/export.test.mjs` → FAIL.
- [ ] **Step 3: Implement** `export.mjs` + route.
- [ ] **Step 4: Run, verify pass.** test file PASS; whole server suite PASS.
- [ ] **Step 5: Commit** — `feat(notes): zip export (note/folder/vault) gathering referenced attachments`.

## Task 8: Client resolver + renderer (both syntaxes, embeds, frontmatter)

**Files:**
- Modify: `src/notes/markdown.js`, `src/notes/resolve.js`, root `package.json` (add `"test"`)
- Test: `src/notes/markdown.test.js` (extend), `src/notes/resolve.test.js` (replace title-index tests)

**Interfaces:**
- Produces: client `buildNoteIndex(notes)` + `resolveLink(target, fromPath, index)` mirroring the server (replaces `buildTitleIndex`); `renderMarkdown(body, { noteIndex, fromPath, attachmentUrl, resolveNoteHref })` that hides leading frontmatter; renders `[[wiki]]`/`![[embed]]`; rewrites **relative** Markdown `src`/`href` (non-`http(s)`/`#`/`mailto:`) — image `src` → `attachmentUrl(relPath)`, note `href` → `resolveNoteHref(...)`; leaves absolute URLs; non-image embeds → download link; all through DOMPurify.

- [ ] **Step 1: Write failing tests:** frontmatter not in output HTML; `[[Note]]` resolved vs unresolved(create); `![[img.png]]` → `<img>` at attachment URL; relative `![](Attachments/x.png)` → attachment URL; relative `[t](Note.md)` → in-app href; absolute `https://…` untouched; `<script>`/`javascript:` sanitized; `![[doc.pdf]]` → download link; `resolve.js` ambiguous/path-qualified mirror the server.
- [ ] **Step 2: Run, verify fail.** `node --test src/notes/markdown.test.js src/notes/resolve.test.js` → FAIL.
- [ ] **Step 3: Implement**; add root script `"test": "node --test src/notes/"`.
- [ ] **Step 4: Run, verify pass.** `npm test` (root) PASS; `cd server && node --test` PASS.
- [ ] **Step 5: Commit** — `feat(notes): client renderer for wiki+markdown links, embeds, frontmatter`.

## Task 9: Client vault API & state

**Files:**
- Modify: `src/notes/api.js`, `src/notes/NotesApp.jsx`
- Test: `src/notes/tree.test.js` is added in Task 10; this task's logic is verified by the shared resolver tests + `npm run build`.

**Interfaces:**
- Consumes: Task 8 resolver; server Tasks 3,5,6,7.
- Produces: `api` methods `getTree()`, `getNote(id)`, `createNote({name,folder})`, `updateNote(id,{name,body,folder})`, `deleteNote(id)`, `createFolder(path)`, `renameFolder(from,to)`, `deleteFolder(path)`, `importVault(file,mode)`, `attachmentUrl(relPath)`, `exportUrl(sel)`; `NotesApp` holds tree + selected note, autosave sends `{name,body,folder}`, builds `noteIndex` from the tree and passes `fromPath`+`attachmentUrl` to the renderer.

- [ ] **Step 1:** Implement the thin fetch wrappers + state wiring (no new pure logic beyond what Task 8/10 test).
- [ ] **Step 2–4:** `npm test` (root) + `cd server && node --test` stay green; `npm run build` succeeds (Expected: build completes, no unresolved imports).
- [ ] **Step 5: Commit** — `feat(notes): client vault API and state wiring`.

## Task 10: Folder-tree sidebar UI

**Files:**
- Create: `src/notes/tree.js` (pure), `src/notes/FolderTree.jsx`
- Modify: `src/notes/NotesApp.jsx`, `src/notes/notes.css`
- Test: `src/notes/tree.test.js` (new)

**Interfaces:**
- Produces: `buildTree(folders, notes) -> nodes` (pure); `FolderTree` — collapsible folders, nested notes, select, actions: new note (into selected folder), new folder, rename (note=file; folder=cascade), delete (recursive, confirmed), move (drag preferred, else "move to…" menu). Control-surface styling.

- [ ] **Step 1: Write failing test** for `buildTree`: flat `folders`+`notes` → correct nesting, root notes at top, empty folders present, deterministic ordering.
- [ ] **Step 2: Run, verify fail.** `node --test src/notes/tree.test.js` → FAIL.
- [ ] **Step 3: Implement** `tree.js` then `FolderTree.jsx` + CSS.
- [ ] **Step 4: Run, verify pass.** `npm test` PASS; `npm run build` OK.
- [ ] **Step 5: Commit** — `feat(notes): folder-tree sidebar`.

## Task 11: Import/export UI + editor properties strip + inline embeds

**Files:**
- Create: `src/notes/ImportDialog.jsx`, `src/notes/ExportMenu.jsx`, `src/notes/Properties.jsx`
- Modify: `src/notes/Editor.jsx`, `src/notes/NotesApp.jsx`, `src/notes/notes.css`
- Test: `src/notes/properties.test.js` (new) if a pure formatting helper is added; else renderer tests (Task 8) cover embeds.

**Interfaces:**
- Consumes: Tasks 8–10.
- Produces: toolbar **Import** (pick `.zip`, choose merge/replace, POST, show `{notes,attachments,folders,warnings}` summary, refresh tree) and **Export** (current note / current folder / whole vault → `exportUrl`); editor preview shows a read-only **properties strip** from parsed frontmatter and renders inline images via `attachmentUrl`; busy state during import.

- [ ] **Step 1:** If a pure helper is added (e.g., format frontmatter props for the strip), write its failing test; else proceed.
- [ ] **Step 2–4:** Implement; `npm test` + `cd server && node --test` green; `npm run build` OK.
- [ ] **Step 5: Commit** — `feat(notes): import/export UI, properties strip, inline embeds`.

## Task 12: Deploy — bootstrap fix, upload limit

**Files:**
- Modify: `server/deploy/bootstrap.sh`
- Test: `server/test/bootstrap-nginx.test.mjs` (new — exercises the pure block-insertion logic)

**Interfaces:**
- Produces: `bootstrap.sh` nginx wiring that inserts the proxy `include`s into the server block containing `listen … 443 … ssl` (never a `server_name` match, so Certbot's redirect block is never chosen), and a `dsnotes-api.conf` snippet that includes `client_max_body_size 64m;`. Factor the block-selection into a small helper the test and the script both call.

- [ ] **Step 1: Write failing test** feeding a fixture vhost (two `server` blocks sharing `server_name`, one with `listen 443 ssl`): the transform inserts the `include`s **inside the 443 block**, leaves the redirect block untouched; single-443-block config also works; `client_max_body_size 64m` present in the api snippet.
- [ ] **Step 2: Run, verify fail.** `cd server && node --test test/bootstrap-nginx.test.mjs` → FAIL.
- [ ] **Step 3: Implement** the helper + snippet change; extract the helper so both the script and the test call it.
- [ ] **Step 4: Run, verify pass.** test file PASS; whole server suite PASS.
- [ ] **Step 5: Commit** — `fix(deploy): target 443 block for proxy include; raise upload limit`.

---

## Notes for execution

- The **owner-run** nginx `client_max_body_size 64m` edit on the live box, and any live import, happen after the branch is deployed — hand over the exact edit; do not attempt classifier-gated live nginx changes unprompted.
- End-of-plan whole-branch review includes a **browser pass**: create folders, move notes, import a small fixture vault, verify inline images + non-image download links + an export round-trip, on desktop and mobile widths.
