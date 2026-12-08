# Notes Feature Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A login-gated, Obsidian-style markdown notebook for one user at `/notes`, backed by SQLite on the Oracle box.

**Architecture:** Static Vite/React frontend (adds client routing for `/notes`) talks to a small Fastify + better-sqlite3 API reverse-proxied by nginx at `/api/`. The API runs as a systemd service; notes live in a SQLite file outside the deploy path. Single-user auth via Argon2id password + JWT in an httpOnly cookie.

**Tech Stack:** Node 20, Fastify, better-sqlite3 (FTS5), argon2, @fastify/jwt, @fastify/cookie, @fastify/rate-limit, node:test; React, react-router-dom, markdown-it, DOMPurify, Vite.

**Spec:** `docs/superpowers/specs/2026-12-08-notes-feature-design.md`

## Global Constraints

- Backend is a **separate package** at `server/` (its deps must never enter the Vite bundle). ESM (`.mjs`). Tests use the built-in `node:test` runner — no test-framework dependency.
- Backend binds **`127.0.0.1:3001`** only; it is never exposed except through nginx `/api/`.
- SQLite path comes from env **`DB_PATH`** (default `./notes.db` in dev); production `/var/lib/dsnotes/notes.db`. WAL mode on.
- DB file and its dir are **excluded from every deploy**; notes persist across deploys.
- Password is set only by the owner via `set-password`; the hash is the only stored form. Claude never handles the plaintext.
- Cookie flags: `httpOnly`, `secure`, `sameSite=lax`. JWT secret is random, stored in the `config` table, generated at first setup, never committed.
- Server is linux-x64 Node 20, matching CI, so better-sqlite3 built in CI ships as-is.
- Vite `base` changes from `'./'` to `'/'` (site is served at the domain root; relative base breaks assets on nested routes like `/notes`). The claude.ai preview artifact is superseded by the self-hosted site.

## Review Focus

- **Unauthenticated access:** every `/api/notes*`, `/api/search`, `/api/tags` returns **401**, never data, without a valid cookie. (Task 6)
- **Stored-markdown XSS:** `<script>`, `onerror=`, `javascript:` URLs in a note body must be stripped from the rendered preview. (Task 9)
- **Wikilink resolution:** titles match **case-insensitively**; an unresolved `[[X]]` is marked so the UI can offer create; resolving is deterministic when two notes share a title (newest wins). (Task 4)
- **Delete integrity:** deleting a note removes its `links`/`tags`/`fts` rows and leaves notes that linked *to* it with an unresolved wikilink (no dangling backlink). (Task 4)
- **Autosave race / persistence:** rapid successive `PUT`s are last-write-wins with a monotonically increasing `updated_at`; a note written before a deploy is still present after one. (Task 4 covers write semantics; Task 11 step verifies persistence.)

---

### Task 1: Backend scaffold + DB layer

**Files:**
- Create: `server/package.json`, `server/src/db.mjs`, `server/.gitignore`
- Test: `server/test/db.test.mjs`

**Interfaces:**
- Produces: `openDb(path: string) => Database` (better-sqlite3 instance with WAL set and schema migrated); schema tables `config`, `notes`, `links`, `tags`, `notes_fts` (FTS5 over title, body with sync triggers).

- [ ] **Step 1: Write the failing test** — `server/test/db.test.mjs`:
  - `test('openDb creates all tables')`: open an in-memory/temp DB; query `sqlite_master` for `name` in each of `config, notes, links, tags, notes_fts`; assert all present.
  - `test('notes_fts stays in sync on insert')`: insert a note row; `SELECT` from `notes_fts` matching a word in the body; assert one hit.
- [ ] **Step 2: Run** `node --test server/test/db.test.mjs` — Expected: FAIL (cannot find `openDb`).
- [ ] **Step 3: Implement `openDb(path)` in `server/src/db.mjs`.** Set `journal_mode=WAL`, `foreign_keys=ON`. Create tables per the spec's data model; create FTS5 `notes_fts` and AFTER INSERT/UPDATE/DELETE triggers that mirror `notes`. `server/package.json`: `type: module`, deps `better-sqlite3`, script `test: node --test`. `server/.gitignore`: `node_modules`, `*.db`, `*.db-*`.
- [ ] **Step 4: Run** `node --test server/test/db.test.mjs` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(notes): backend db layer and schema`.

---

### Task 2: Pure parsing helpers

**Files:**
- Create: `server/src/parse.mjs`
- Test: `server/test/parse.test.mjs`

**Interfaces:**
- Produces: `extractWikilinks(body: string) => string[]` (unique target titles from `[[...]]`, trimmed, `[[A|alias]]` → `A`); `extractTags(body: string) => string[]` (unique `#tag`, no `#`, excludes `#` inside code spans/fenced blocks); `makeExcerpt(body: string, n=160) => string` (plain text, markdown/`[[]]` stripped, clamped).

- [ ] **Step 1: Write the failing test** — assertions:
  - `extractWikilinks('see [[Alpha]] and [[Beta|b]] and [[Alpha]]')` → `['Alpha','Beta']`.
  - `extractTags('#foo and `#notag` and #bar')` → `['foo','bar']`.
  - `makeExcerpt('# Title\n\nBody **text** [[Link]] here', 20)` → starts with `Body text Link`, length ≤ 20 (+ellipsis rule as implemented).
- [ ] **Step 2: Run** `node --test server/test/parse.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement the three functions in `server/src/parse.mjs`.** Regex-based; strip fenced/inline code before tag scan.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(notes): markdown parse helpers`.

---

### Task 3: Auth

**Files:**
- Create: `server/src/auth.mjs`
- Test: `server/test/auth.test.mjs`

**Interfaces:**
- Consumes: `openDb` (Task 1).
- Produces: `authPlugin(fastify, opts)` — a Fastify plugin registering `@fastify/cookie`, `@fastify/jwt` (cookie mode, secret from `config.jwt_secret`), `@fastify/rate-limit` on login; routes `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`; and decorator `fastify.requireAuth` (preHandler returning 401 when no valid cookie). Also `setPassword(db, plaintext)` → writes `config.password_hash` (argon2id) and ensures `config.jwt_secret`.

- [ ] **Step 1: Write the failing test** (build a Fastify app with a temp DB, `setPassword(db,'pw')`, use `app.inject`):
  - `login wrong password → 401`; `login correct → 200 and sets a cookie`.
  - `GET /api/auth/me without cookie → 401`; `with login cookie → 200 {authed:true}`.
  - `logout clears the cookie` (Set-Cookie with past expiry / empty).
- [ ] **Step 2: Run** `node --test server/test/auth.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement `server/src/auth.mjs`.** Add deps `argon2 @fastify/jwt @fastify/cookie @fastify/rate-limit`. `requireAuth` verifies the JWT cookie; login compares with `argon2.verify`; on success signs a 7-day JWT into the cookie with the spec's flags.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(notes): single-user auth with argon2 + jwt cookie`.

---

### Task 4: Notes CRUD, links, tags, backlinks

**Files:**
- Create: `server/src/notes.mjs`
- Test: `server/test/notes.test.mjs`

**Interfaces:**
- Consumes: `openDb` (1), `extractWikilinks`/`extractTags`/`makeExcerpt` (2), `requireAuth` (3).
- Produces: `notesRoutes(fastify, opts)` guarding all routes with `requireAuth`:
  `GET /api/notes` (`[{id,title,updated_at,excerpt}]`, optional `?tag=`),
  `GET /api/notes/:id` (`{id,title,body,created_at,updated_at,backlinks:[{id,title}]}`),
  `POST /api/notes {title}` → `{id,...}`, `PUT /api/notes/:id {title,body}` (re-syncs links+tags+fts, bumps `updated_at`), `DELETE /api/notes/:id`.
  Helper `resolveTitle(db,title) => id|null` (case-insensitive, newest `updated_at` wins).

- [ ] **Step 1: Write the failing test** (authed inject helper):
  - create → get returns it; `PUT` with body `see [[Other]] #x` creates link+tag rows; `GET /api/notes?tag=x` returns it.
  - backlinks: create `Other`, then a note linking `[[Other]]`; `GET` Other → `backlinks` contains the linking note.
  - **delete integrity** (Review Focus): delete `Other`; its `links/tags/fts` rows gone; the note that linked to it still exists and `resolveTitle('Other')` → null.
  - **resolution case** (Review Focus): `resolveTitle('other')` matches note titled `Other`.
- [ ] **Step 2: Run** `node --test server/test/notes.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement `server/src/notes.mjs`.** IDs via `crypto.randomUUID()`. On write, delete+reinsert this note's `links`/`tags`. Backlinks = notes whose `links.target_title` matches (case-insensitive) this note's title.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(notes): notes CRUD with links, tags, backlinks`.

---

### Task 5: Full-text search

**Files:**
- Modify: `server/src/notes.mjs` (add route) or Create `server/src/search.mjs`
- Test: `server/test/search.test.mjs`

**Interfaces:**
- Produces: `GET /api/search?q=` (requireAuth) → `[{id,title,excerpt}]` ranked by FTS5 `rank`, empty array for blank `q`.

- [ ] **Step 1: Write the failing test:** seed three notes; `search?q=<word in two>` returns exactly those two; `search?q=` (blank) → `[]`.
- [ ] **Step 2: Run** `node --test server/test/search.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the route querying `notes_fts` with a sanitized MATCH (escape FTS operators) ordered by `rank`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(notes): FTS5 search endpoint`.

---

### Task 6: App assembly + set-password script

**Files:**
- Create: `server/src/app.mjs`, `server/src/index.mjs`, `server/scripts/set-password.mjs`
- Test: `server/test/app.test.mjs`

**Interfaces:**
- Consumes: all above.
- Produces: `buildApp({dbPath}) => Fastify` registering `authPlugin` + `notesRoutes` + search under `/api`; `index.mjs` reads `DB_PATH`/`PORT` env and `listen` on `127.0.0.1`. `set-password.mjs` reads a password from a hidden prompt and calls `setPassword`.

- [ ] **Step 1: Write the failing test** (Review Focus — unauthenticated): build app, assert `GET /api/notes`, `GET /api/search?q=a`, `GET /api/tags` each return **401** with no cookie; assert `GET /api/health` → 200.
- [ ] **Step 2: Run** `node --test server/test/app.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement `buildApp`, `index.mjs`, and `set-password.mjs`** (uses `node:readline` with muted output for the prompt; writes only the hash). Add `start`/`set-password` scripts to `server/package.json`.
- [ ] **Step 4: Run** — Expected: PASS; also run the full backend suite `cd server && node --test` → all PASS.
- [ ] **Step 5: Commit** `feat(notes): assemble api app, index entry, set-password cli`.

---

### Task 7: Frontend routing (site + /notes shell)

**Files:**
- Modify: `vite.config.js` (base `'/'`), `src/App.jsx` (becomes router)
- Create: `src/routes/Site.jsx` (current site content moved here), `src/routes/NotesRoute.jsx` (placeholder shell)
- Test: manual (no logic to unit test yet)

**Interfaces:**
- Produces: `BrowserRouter` with `/` → `Site`, `/notes/*` → `NotesRoute`.

- [ ] **Step 1:** Add `react-router-dom`. Move the current `App.jsx` body (Nav…Footer) into `src/routes/Site.jsx`; make `App.jsx` render the router. Set `base: '/'` in `vite.config.js`.
- [ ] **Step 2: Verify** `npm run build` succeeds and `npm run preview` serves `/` (full site) and `/notes` (placeholder) — load both.
- [ ] **Step 3: Commit** `feat(notes): client routing, site at / and /notes shell`.

---

### Task 8: Auth client + login gate

**Files:**
- Create: `src/notes/api.js`, `src/notes/useAuth.js`, `src/notes/LoginForm.jsx`
- Modify: `src/routes/NotesRoute.jsx`
- Test: manual

**Interfaces:**
- Produces: `api` (`login`, `logout`, `me`, `listNotes`, `getNote`, `createNote`, `updateNote`, `deleteNote`, `search`, `tags`) using `fetch` with `credentials:'include'`; `useAuth()` → `{authed, loading, login, logout}`; `NotesRoute` shows `LoginForm` when not authed, else the app (Task 10).

- [ ] **Step 1:** Implement `api.js` (all calls hit `/api/...`), `useAuth` (calls `me` on mount), `LoginForm` (password field, error on 401), gate in `NotesRoute`.
- [ ] **Step 2: Verify** against a locally running backend: wrong password shows error; correct logs in and persists on reload; logout returns to the form.
- [ ] **Step 3: Commit** `feat(notes): auth client and login gate`.

---

### Task 9: Markdown rendering + wikilinks (sanitized)

**Files:**
- Create: `src/notes/markdown.js`
- Test: `src/notes/markdown.test.js` (run via `node --test` with jsdom-free pure checks, or Vitest if added — prefer a pure string test)

**Interfaces:**
- Produces: `renderMarkdown(body: string, {resolve(title)=>id|null}) => string` (sanitized HTML; `[[Title]]` → `<a data-note-title>` with a class marking resolved vs unresolved; `#tag` → `<a data-tag>`).

- [ ] **Step 1: Write the failing test** (Review Focus — XSS):
  - `renderMarkdown('<script>alert(1)</script>')` output contains no `<script`.
  - `renderMarkdown('[a](javascript:alert(1))')` output has no `javascript:` href.
  - `[[Foo]]` with `resolve` returning an id → anchor has the resolved class; returning null → unresolved class.
- [ ] **Step 2: Run** the test — Expected: FAIL.
- [ ] **Step 3: Implement** with `markdown-it` (a custom inline rule for `[[...]]` and `#tag`) then `DOMPurify.sanitize` (allow `data-*`; forbid scripts; restrict link protocols). Add deps `markdown-it`, `dompurify`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(notes): sanitized markdown with wikilinks and tags`.

---

### Task 10: Notes app UI + styles (incl. pretty scrollbar)

**Files:**
- Create: `src/notes/NoteList.jsx`, `src/notes/Editor.jsx`, `src/notes/Backlinks.jsx`, `src/notes/NotesApp.jsx`, `src/notes/notes.css`
- Modify: `src/routes/NotesRoute.jsx` (render `NotesApp` when authed)
- Test: manual

**Interfaces:**
- Consumes: `api` (8), `renderMarkdown` (9).
- Produces: `NotesApp` — three-pane layout (sidebar `NoteList` with search + tag filter, center `Editor`, right `Backlinks`), debounced autosave (~800 ms + on blur), wikilink clicks navigate (create-on-click when unresolved), new-note and delete actions.

- [ ] **Step 1:** Build the components and `NotesApp` wiring. Editor = markdown `<textarea>` + live preview (side-by-side ≥900px, toggle below). Clicking a `data-note-title` resolves or creates then opens; `data-tag` filters the list.
- [ ] **Step 2: Style** in `notes.css` reusing the site's tokens (graphite base, amber/cyan, Space Grotesk / IBM Plex). Include a **custom scrollbar** applied app-wide: thin, track transparent, graphite thumb that brightens on hover, with `scrollbar-width`/`scrollbar-color` (Firefox) and `::-webkit-scrollbar*` (WebKit) fallbacks. Respect reduced-motion.
- [ ] **Step 3: Verify** end-to-end locally (backend running): create/edit/delete, autosave survives reload, wikilink create-on-click, backlinks update, search + tag filter work, mobile layout stacks, scrollbar styled in both engines.
- [ ] **Step 4: Commit** `feat(notes): notes app UI, autosave, styled scrollbar`.

---

### Task 11: Deployment (systemd unit, bootstrap, CI)

**Files:**
- Create: `server/deploy/dsnotes.service`, `server/deploy/bootstrap.sh`
- Modify: `.github/workflows/deploy.yml`
- Test: live verification

**Interfaces:**
- Produces: a systemd unit running `node /opt/dsnotes/src/index.mjs` as user `dsnotes` with `EnvironmentFile=/etc/dsnotes/dsnotes.env`; `bootstrap.sh` (idempotent, **owner runs once**) installs Node 20, creates the `dsnotes` user, `/var/lib/dsnotes` and `/opt/dsnotes`, installs the unit, and adds the nginx `location /api/ { proxy_pass http://127.0.0.1:3001; ... }` block; CI deploy that also ships `server/` to `/opt/dsnotes` and `sudo systemctl restart dsnotes`.

- [ ] **Step 1:** Write `dsnotes.service` and `bootstrap.sh` (bootstrap also prints the next step: run `set-password`). DB dir stays owned by `dsnotes`, outside deploy paths.
- [ ] **Step 2:** Extend `deploy.yml`: add a step to `npm ci` in `server/` on the runner (builds better-sqlite3 for linux-x64/Node 20), tar `server/` (incl. `node_modules`, excluding `*.db*`), ship to `/opt/dsnotes`, then `sudo systemctl restart dsnotes`. Frontend step unchanged.
- [ ] **Step 3: Owner runs** `bootstrap.sh` on the server, then `cd /opt/dsnotes && npm run set-password` (hand these over; classifier-gated steps are the owner's to run).
- [ ] **Step 4: Verify (persistence + auth, Review Focus):** push to `main`; after the Action succeeds, `curl https://debajyotisarkar.online/api/health` → 200; `/api/notes` without cookie → 401; log in via the UI, create a note, trigger another deploy, confirm the note is still there.
- [ ] **Step 5: Commit** `ci(notes): systemd service, bootstrap, backend deploy`.

---

### Task 12: Branch review & finish

- [ ] **Step 1:** Run the full backend suite and `npm run build` for the frontend; confirm all green.
- [ ] **Step 2:** Invoke `superpowers:requesting-code-review` for the whole branch (focus: the Review Focus list — auth gating, XSS sanitization, wikilink/delete integrity, autosave/persistence).
- [ ] **Step 3:** Address findings, then finish per `superpowers:finishing-a-development-branch`.
