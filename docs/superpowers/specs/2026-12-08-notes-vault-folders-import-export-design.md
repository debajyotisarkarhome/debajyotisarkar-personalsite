# Design: Notes vault — folders, subfolders, and Obsidian import/export

**Date:** 2026-12-08
**Status:** Awaiting approval
**Owner:** Debajyoti Sarkar
**Builds on:** `2026-12-08-notes-feature-design.md` (the v1 "Core notebook"). This
is v2. It lifts the v1 non-goals "No importing an existing Obsidian vault" and
"No vault export".

## Intent & why

The owner keeps a real Obsidian vault and wants to **pull it into this app** and
use it as the primary notebook, reachable anywhere without syncing a local vault.
So the app must grow from a flat list of notes into a **vault**: a tree of
folders and subfolders holding markdown notes *and* their attachments (images,
PDFs, etc.), with **full-fidelity import** of an existing Obsidian vault and
**export** back out at any granularity (single note, a folder subtree, or the
whole vault). Export must produce a tree Obsidian can open directly, so the
round-trip is lossless.

## Goals (v2)

- **Folders & subfolders.** Notes live at a vault-relative path
  (`Projects/Acme/Meeting.md`). Arbitrary nesting depth. Empty folders persist.
- **Filename IS the name (Obsidian-style).** A note has no separate "title": its
  **name** is its filename (`Meeting`), it is what `[[Meeting]]` targets, and it is
  what export writes. Renaming a note rewrites its `rel_path` (and its export
  filename). The editor edits the name + body; search indexes name + body.
- **Folder operations.** Create, rename, move, delete (recursive) folders; move
  notes between folders; create a note inside a chosen folder.
- **Attachments.** Non-markdown files (images, PDFs, etc.) are stored and served,
  gated behind auth. Embedded images (`![[image.png]]` or `![](path)`) render
  inline; non-image embeds render as a download link.
- **Frontmatter.** YAML frontmatter (`---` blocks) is kept **byte-verbatim** in the
  note body on round-trip. The editor edits the full body (YAML included, so it can
  be hand-edited); the rendered preview hides the YAML and shows a compact
  read-only "properties" strip. `aliases` and `tags` from frontmatter are honored
  (alias → wikilink resolution; tags → tag index), in addition to inline `#tags`.
- **Links in both syntaxes (owner: "support both").** Resolve and render **both**
  Obsidian wiki forms (`[[Note]]`, `[[Folder/Note]]`, `[[Note#heading]]`,
  `[[Note|alias]]`, `![[img.png]]`) **and** standard-Markdown relative forms
  (`[text](Note.md)`, `![alt](Attachments/img.png)`). Relative `href`/`src` are
  rewritten to the resolved note route / the auth-gated attachment endpoint;
  absolute `http(s)://` URLs are left alone. No broken, unauthenticated `<img>`.
- **Import.** Upload a **`.zip` of the vault**. Server unzips, recreates the folder
  tree, notes (paths preserved, bodies verbatim), and attachments. Skips
  `.obsidian/`, `.trash/`, and dotfiles. Two modes: **merge** (default) and
  **replace entire vault** (one click away in the dialog).
- **Export.** Download a `.zip` of a single note, a folder subtree, or the whole
  vault, reproducing the folder tree with `.md` + attachment files — **including
  every attachment the exported notes embed, wherever it lives** (so a folder/note
  export has no dead image links), each at its original `rel_path`.
- **Preserve v1.** Live rendered preview, backlinks, tags, full-text search,
  autosave, mobile/desktop layouts keep working, now folder-aware.

## Non-goals (v2)

- No **live two-way sync** with a local vault (one-shot import + export; the owner
  confirmed migration, not sync).
- No graph view, canvas, command palette, daily-notes automation, or plugins.
- No **auto-rewriting of links on rename/move.** Because filename = name, renaming a
  note changes its link target name; v2 does not chase and rewrite referring links
  (Obsidian's "update links on rename"). Moving a note between folders does **not**
  change its name, so name-based links survive moves; only path-qualified
  `[[Folder/Note]]` / `[](path)` references to a *renamed or moved* file need a
  manual fix. (Link-rewrite-on-rename is a clean later addition.)
- No **inline PDF viewer** (owner: download link is fine); non-image embeds are
  download links in v2.
- No multi-user / sharing / public notes (unchanged from v1).

## Anti-goals (what would make this a failure)

- Any vault content (notes **or attachments**) readable without logging in.
- Import writing a file **outside** the vault/attachment store (zip-slip), or a
  malicious archive exhausting disk/RAM (zip-bomb).
- A served attachment executing script in the app's origin (SVG/HTML XSS).
- Losing data: a lossy round-trip, an import silently clobbering notes, or GC
  deleting a blob another note still references.
- Destabilizing the ~950 MB box during an import.

## Constraints

- Host, deploy, DB, auth: unchanged from v1 (Oracle x86_64 Ubuntu, nginx + `/api`
  proxy, GitHub Actions deploy, `dsnotes` systemd service, SQLite at
  `/var/lib/dsnotes/notes.db` WAL, JWT-cookie auth, all routes behind `requireAuth`).
- **New dependencies must be pure-JS** (no native build) to match the project's
  CI/prebuilt philosophy:
  - `fflate` — zip/unzip (pure JS, streaming, zero-dep).
  - `@fastify/multipart` — upload handling.
  - `js-yaml` — parse frontmatter for `aliases`/`tags` only.
- Attachment store lives under the existing systemd `ReadWritePaths=/var/lib/dsnotes`
  (`/var/lib/dsnotes/attachments/`), so no unit-hardening change is needed.
- One **owner-run deploy change**: nginx `client_max_body_size` on `/api/`
  (default 1 MB is too small). Vault is small (<~50 MB) → **`64m`** with headroom.

## Approaches considered

**Overall shape:**

- **A. Full vault, one-shot import/export (chosen).** Path-identified notes +
  on-disk attachment store; import/export via `.zip`; dynamic path-aware link
  resolution. — Matches "pull my vault here" exactly; lossless round-trip; bounded,
  shippable scope.
- **B. Markdown + folders only (rejected).** Cheaper, but attachments are dropped
  or left as dead `![[…]]` links — fails the owner's "everything".
- **C. Live two-way sync (rejected).** A sync engine against a mounted folder/git.
  Far larger, ongoing moving parts; more than a migration needs.

**Attachment storage:**

- **On-disk, content-addressed (chosen).** Files at
  `/var/lib/dsnotes/attachments/<sha256[0:2]>/<sha256>`, metadata in a DB table.
  Large binaries serve straight from disk, the DB stays lean, identical files
  dedupe. — vs. BLOBs in SQLite (bloats the DB, slower large-file serving) or an
  external object store (owner chose a local box; no external dependency).

**Import transport:**

- **`.zip` upload (chosen).** One file, reliable across browsers, preserves the
  tree, and an Obsidian vault zips trivially. — vs. `webkitdirectory` folder upload
  (flaky, thousands of requests); may be added later, same server parser.

**Link resolution storage:**

- **Store raw link target + normalized name; resolve dynamically at read time
  (chosen).** Correct as notes are added/moved, matches Obsidian's live behavior,
  vault sizes here are modest. — vs. resolving to a fixed note id at write time
  (stale when targets appear/move later).

## Data model & migration

Current schema (v1): `notes(id TEXT uuid PK, title, body, created_at, updated_at)`,
`links(source_id, target_title)`, `tags(note_id, tag)`, `notes_fts` (FTS5 external
content on `notes.rowid`) + insert/delete/update triggers, `config(key,value)`.

**Migration is versioned.** Add `config['schema_version']`; `migrate()` applies
ordered steps idempotently (the current block is step 1; the changes below are
step 2+). Existing notes are preserved.

**`notes` reworked** (keep `id` TEXT uuid PK). Because filename = name, v1's `title`
becomes `name`:
- `rel_path TEXT NOT NULL UNIQUE` — vault-relative path incl. `.md`
  (`Projects/Acme/Meeting.md`). Identity for import/export.
- `name TEXT NOT NULL` — basename without `.md` (`Meeting`); display name AND
  wikilink target. (Replaces v1 `title`.)
- `folder TEXT NOT NULL DEFAULT ''` — dirname (`Projects/Acme`); `''` = vault root.
- `body TEXT NOT NULL` — full markdown, verbatim (frontmatter included).
- `frontmatter TEXT` — raw YAML block if the body starts with one, else NULL
  (a parsed convenience copy; the body remains the source of truth).
- Backfill existing notes: `name = title`, `folder = ''`,
  `rel_path = uniquify(sanitize(name) + '.md')`. Then the FTS mirror + triggers are
  rebuilt to index **`name, body`** (was `title, body`); the `title` column is
  dropped after the rebuild. (better-sqlite3 11 bundles a recent SQLite with
  `DROP COLUMN`; order matters — rebuild FTS/triggers before dropping.)

**New `folders` table** (so empty folders persist and rename/move cascade):
```
folders(id INTEGER PK, path TEXT NOT NULL UNIQUE, created_at, updated_at)
-- path like 'Projects/Acme'; the root '' is implicit, not stored.
```

**New `attachments` table:**
```
attachments(
  id TEXT PK,                     -- uuid
  rel_path TEXT NOT NULL UNIQUE,  -- 'Attachments/diagram.png'
  name TEXT NOT NULL,             -- 'diagram.png'
  folder TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,           -- blob on disk keyed by this; shared across rows
  created_at, updated_at
)
```

**`links` reworked** to `(source_id, target_raw, target_name)`:
- `target_raw` — the link as written, minus `|alias` and `#subpath` (may contain a
  `/` path); covers both `[[…]]` and standard-Markdown relative targets.
- `target_name` — normalized lowercased basename, indexed, for fast backlink lookup.
- Backlinks for note N = links whose `target_name = lower(N.name)` **and** whose
  `resolve(target_raw, fromPath)` picks N. `tags` unchanged.

## Blob lifecycle / garbage collection

Blobs are content-addressed and shared: several `attachments` rows (even across
folders) may point at one `sha256`. **A blob is deleted only when the last
`attachments` row referencing that `sha256` is gone** (refcount by sha256). This
rule runs on every path that removes attachment rows: note delete (attachments are
independent rows, so a note delete alone removes nothing unless the attachment row
itself is deleted — see below), folder delete (recursive, removes attachment rows
under the path), `mode=replace` (wipes rows then GCs), and `mode=merge` overwrite of
an existing `rel_path` with new content (old sha256 loses a reference). Never delete
a blob whose sha256 still has a referencing row. (Note: v2 attachments are managed
by import and folder/attachment operations, not tied to a single note via FK, so
deleting a note does not delete shared vault attachments — matching Obsidian, where
deleting a note never deletes files in `Attachments/`.)

## Wikilink / embed / Markdown-link resolution (precise)

`resolve(target, fromPath) -> noteId | null` (plus an attachment variant):
1. Split off `|alias` (display only) and `#heading` / `#^block` (sub-target; v2
   resolves to the note, not the heading).
2. If `target` contains `/` (or ends in `.md`): path-ish. Match a note whose
   `rel_path` equals `target` (with/without `.md`), else whose `rel_path` ends with
   `target(.md)`.
3. Else (bare name): candidates = notes where `lower(name) = lower(target)`, plus
   notes whose frontmatter `aliases` contains `target`. One → it. Several → pick
   deterministically: same folder as `fromPath` first, then shallowest `rel_path`,
   then lexicographically smallest `rel_path`.
4. None → unresolved (renders as a "create" link, as in v1).

Embeds `![[x]]` and `![](x)` resolve against `attachments` first (anything with a
file extension) then notes. **Standard-Markdown rewriting:** after markdown-it
render, rewrite every relative (non-`http(s)`, non-`#`, non-`mailto:`) `src`/`href`:
image `src` → `/api/attachments/by-path/<resolved rel_path>`; link `href` → the
in-app note route for the resolved note, or an unresolved marker. Absolute URLs are
untouched. All output still passes through DOMPurify.

## API surface (all under `requireAuth`)

Notes/folders:
- `GET /api/tree` → folders + notes for the sidebar (`{id, name, folder, rel_path, updated_at}`).
- `GET /api/notes`, `GET /api/notes/:id` (returns `rel_path/name/folder`, resolved
  embeds, name-based backlinks), `POST /api/notes` (accepts target `folder`),
  `PUT /api/notes/:id` (edits `name`, `body`, and/or `folder`; a **name or folder**
  change recomputes `rel_path`; a body change re-syncs frontmatter/links/tags),
  `DELETE /api/notes/:id`.
- `POST /api/folders` (create), `PUT /api/folders` (rename/move, cascades child
  `rel_path`s), `DELETE /api/folders?path=…` (recursive; confirmed in UI).
- `GET /api/search`, `GET /api/tags` — folder-aware.

Attachments:
- `GET /api/attachments/by-path/*` (and/or `/:id`) → the file, auth-gated, with the
  security headers below. Attachments are created/replaced via **import** in v2 (no
  separate upload endpoint yet; editor paste-image is a later addition).

Import/export:
- `POST /api/import` (multipart: `file` = `.zip`, `mode` = `merge|replace`) →
  `{ notes, attachments, folders, skipped, warnings }`.
- `GET /api/export?scope=vault | ?folder=<path> | ?note=<id>` → streamed
  `application/zip`, `Content-Disposition: attachment; filename="…"`.

## Import pipeline (server)

1. Receive the upload (stream to a temp file under `/var/lib/dsnotes/tmp`, never
   `/tmp`). Enforce a max upload size (`64m`).
2. Decompress with `fflate`, enforcing **zip-bomb caps**: max total uncompressed
   bytes and max entry count; abort over the cap.
3. **Sanitize every entry path**: normalize; reject `..` segments, absolute paths,
   Windows drive letters, NUL bytes, and anything resolving outside the vault root.
   Skip `.obsidian/`, `.trash/`, and dot-entries.
4. `.md`/`.markdown` → a note: `rel_path/name/folder`, `body` verbatim, parse
   frontmatter (`js-yaml`, tolerant — a parse failure keeps the body, drops the
   parsed copy), extract links/tags. Other files → an attachment: sha256, write the
   blob if absent, upsert metadata, infer `mime` from **extension** (not content
   claims). Every directory → a `folders` row.
5. `mode=replace`: in one transaction, delete all note/folder/attachment rows (then
   GC blobs), then insert. `mode=merge`: upsert by `rel_path` (import is source of
   truth on collision; old blob refcount decremented, GC'd if orphaned); report
   overwrites in `warnings`.
6. Whole import is one SQLite transaction (atomic; a mid-import failure leaves the
   vault untouched). Temp files cleaned in a `finally`.

## Attachment serving security (critical)

- **Auth-gated** like everything else; no public attachment URLs.
- Always `X-Content-Type-Options: nosniff`.
- **Images** (`png jpg jpeg gif webp avif`) served inline with their mime so embeds
  render.
- **SVG and every non-image type** (incl. `html xml pdf`) served with
  `Content-Disposition: attachment` (download, not inline) **and**
  `Content-Security-Policy: default-src 'none'; sandbox;` — a booby-trapped SVG/HTML
  cannot run script in the app origin. Non-image embeds render in the note as a
  download link, not an inline frame.
- `rel_path` is validated the same way as import paths before hitting disk.

## Export pipeline (server)

Stream a zip with `fflate`. Select notes by scope (`note` → that note; `folder` →
notes whose `rel_path` is under `<path>/`; `vault` → all). **Attachments included =
every attachment referenced by an embed in the selected notes (resolved via the
embed resolver) PLUS, for `folder`/`vault` scope, any attachment whose `rel_path` is
under the path** — union, deduped. Each note's `body` is written **verbatim**
(frontmatter included) at its `rel_path`; each attachment blob at its `rel_path`.
Filename: `<name>.zip` / `<folder>.zip` / `vault-YYYY-MM-DD.zip`.

## Frontend / UI

- **Sidebar → folder tree.** Collapsible folders, notes nested under them, root
  notes at top. New-note (into the selected folder), new-folder, rename (of a note =
  rename its file; of a folder = rename + cascade), delete (recursive, confirmed),
  move (drag-and-drop or a "move to…" menu — builder's choice, drag preferred).
- **Toolbar.** Import (file picker → `.zip`, choose merge/replace, show the result
  summary) and Export (current note / current folder / whole vault). Import shows a
  simple busy state (small vault; no detailed progress bar needed).
- **Editor/preview.** The textarea holds the full body incl. frontmatter (hand-
  editable); the preview hides the YAML and shows a compact read-only properties
  strip; embedded images render inline via the attachment endpoint; non-image
  embeds render as download links; `[[links]]` and standard-Markdown relative links
  are clickable and path-aware.
- Styling follows the existing **control-surface** design system (graphite/amber/
  cyan, Space Grotesk / IBM Plex). Tree, import/export dialogs, and properties strip
  are new surfaces to style within it.

## Testing (TDD)

Pure/unit: path sanitization incl. **zip-slip** vectors; frontmatter split/parse;
path-aware `resolve()` (ambiguous names, path-qualified, alias, subpath); **standard-
Markdown relative src/href rewriting** (image → attachment endpoint, note link →
route, absolute URL untouched); mime inference; sha256 content-addressing/dedupe;
**refcount GC** (shared blob survives while a reference remains; orphan removed).
Integration: migration from a v1 DB (notes get valid `rel_path`s, `name` replaces
`title`, FTS still queries name+body); import a fixture vault (folders, notes,
attachments, frontmatter, `.obsidian/` skipped) and assert the tree; **round-trips**
— vault-scope *and* folder-scope (folder export includes a referenced attachment
that lives in a root `Attachments/` folder) — import → export → re-import equals the
original; merge-vs-replace; zip-bomb cap aborts; attachment serving headers (image
inline; SVG/HTML as sandboxed download; 401 without cookie); note rename rewrites
`rel_path`. Run the full backend + frontend suites green before done.

## Deploy changes

- **Owner-run nginx change (classifier-gated):** add `client_max_body_size 64m;` to
  the `/api/` location. Cleanest in the `dsnotes-api.conf` snippet so it's captured
  in config; owner applies the edit and reloads nginx (Claude hands over the exact
  edit).
- `bootstrap.sh` already has two known fixes pending (insert the proxy include into
  the `listen 443 ssl` block, not the redirect block; add `client_max_body_size`) —
  folded in here.
- Migration runs automatically on service start (`openDb → migrate`). Attachments +
  tmp dirs are created under the existing RW path; no systemd change.
- New npm deps install via the deploy's `npm ci` in `server/`; all pure-JS, no
  native-build/CI risk.

## What's left to the builder

Idiomatic React structure for the tree component and dialogs; exact CSS within the
control-surface system; drag-and-drop library vs. a manual "move to…" menu; the
precise properties-strip presentation; minor API ergonomics (field names, status
codes) within the surface above; tie-break details of ambiguous resolution beyond
the stated ordering. Everything in Goals, the data model, the resolution algorithm,
blob GC, and the security sections is fixed.

## Owner decisions (answered 2026-12-08)

1. **Note identity:** filename **is** the name (Obsidian-style); no separate title;
   rename rewrites the file and export name.
2. **Link syntax:** **support both** `[[ ]]`/`![[ ]]` and standard-Markdown
   `[]()`/`![]()` relative references.
3. **Non-image embeds:** **download link** (no inline PDF viewer in v2).
4. **Vault size:** small (<~100 notes, <~50 MB) → `client_max_body_size 64m`, simple
   busy state, no detailed progress UI.
5. **Import default:** **merge**, with **replace entire vault** one click away.
