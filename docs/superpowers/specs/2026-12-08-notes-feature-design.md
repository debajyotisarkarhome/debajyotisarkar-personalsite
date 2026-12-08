# Design: Notes — a login-gated, Obsidian-style markdown notebook

**Date:** 2026-12-08
**Status:** Awaiting approval
**Owner:** Debajyoti Sarkar

## Intent & why

A private notebook for one person (the owner), reachable at
`https://debajyotisarkar.online/notes`, gated behind a login. It should feel
like Obsidian: markdown, `[[wikilinks]]`, backlinks, tags, fast search. Notes
are authored in the browser and persisted server-side in SQLite, so they are
available from any device without syncing a local vault.

## Goals (v1 — "Core notebook")

- Single-user login; everything under `/notes` and `/api/notes` requires auth.
- Create / edit / delete notes; markdown body with a live rendered preview.
- `[[wikilinks]]`: clickable; clicking an unresolved link **creates** that note.
- Backlinks panel ("linked mentions") for the open note.
- `#tags`: parsed from the body, usable to filter the note list.
- Full-text search across title + body.
- Autosave (debounced) so nothing is lost.
- Works on mobile (stacked layout) and desktop (three-pane).

## Non-goals (v1)

- No multi-user, sharing, or public notes.
- No real-time collaboration.
- No graph view, command palette, daily notes, or vault export (these were the
  Tier-2/3 options; deferred, designed to be addable later).
- No importing an existing Obsidian vault (addable later as a one-off importer).

## Anti-goals (what would make this a failure)

- Notes ever being readable without logging in.
- Losing a note (no silent data loss; autosave + single source of truth in DB).
- The owner's password being handled in plaintext anywhere, or by Claude.
- The always-on service destabilizing the 950 MB box.

## Constraints

- Host: existing Oracle box (Ubuntu 26.04, **x86_64**, 2 vCPU, ~950 MB RAM),
  nginx serving the static site over HTTPS, deploys via GitHub Actions.
- DB: local **SQLite** (owner's choice).
- Must coexist with the current static marketing site and its CI deploy.

## Approaches considered

**Architecture — how the app attaches to the current static site:**

- *A. Static frontend + separate API service (chosen).* Keep the Vite build
  static (served by nginx as today). Add a small Node API service, reverse-proxied
  at `/api/`. The notes UI is part of the same frontend build, reached via a new
  client route `/notes`. — Minimal change to the existing deploy; one frontend
  build; backend is a clean, small API.
- *B. One Node server serves everything (API + all HTML).* Rejected: throws away
  the simple static/CDN-friendly hosting of the marketing site and makes the whole
  site depend on the Node process being up.
- *C. Serverless / third-party backend (e.g. Supabase).* Rejected: the owner
  explicitly chose local SQLite on their own box; no external dependency wanted.

**Editor:**

- *Textarea + live preview (chosen for v1).* A markdown `<textarea>` beside a
  rendered, sanitized preview with clickable wikilinks. Reliable, light, fast to
  ship. — CodeMirror 6 (true Obsidian-style single-pane live preview) is a clean
  future upgrade but adds complexity; not needed to be useful.

**Auth:**

- *Single password + signed-cookie session (chosen).* One credential. Argon2id
  hash stored in the DB. Login issues a JWT in an httpOnly, Secure, SameSite=Lax
  cookie (7-day expiry). Login endpoint rate-limited. — Simple, stateless, and
  appropriate for exactly one user. Full user tables/OAuth would be overkill.

## The decided build

### Stack
- **Backend:** Node 20, **Fastify**, **better-sqlite3**, **argon2**,
  **@fastify/jwt**, **@fastify/cookie**, **@fastify/rate-limit**. Listens on
  `127.0.0.1:3001` (never exposed directly; only nginx reaches it).
- **Frontend:** existing React/Vite app + **react-router-dom** for `/` vs
  `/notes`; **markdown-it** + **DOMPurify** for rendering.

### Data model (SQLite, WAL mode)
- `config(key TEXT PRIMARY KEY, value TEXT)` — stores the Argon2 password hash
  and the JWT signing secret (generated on first setup).
- `notes(id TEXT PK, title TEXT, body TEXT, created_at, updated_at)`.
- `links(source_id, target_title)` — parsed from `[[...]]` on save; backlinks
  are notes whose `links.target_title` matches a note's title (case-insensitive).
- `tags(note_id, tag)` — parsed from `#tag` on save.
- `notes_fts` — FTS5 virtual table over (title, body), kept in sync by triggers.

### API (all `/api/notes*` require a valid session)
- `POST /api/auth/login {password}` → set cookie · `POST /api/auth/logout`
  · `GET /api/auth/me`
- `GET /api/notes` (list: id, title, updated_at, excerpt; optional `?tag=`)
- `GET /api/notes/:id` (note + resolved backlinks)
- `POST /api/notes {title}` · `PUT /api/notes/:id {title, body}`
  · `DELETE /api/notes/:id`
- `GET /api/search?q=` (FTS5) · `GET /api/tags`

### Frontend behavior
- `/notes`: if not authed → login form; else the app.
- Layout: left sidebar (search box, note list, tag filter), center
  editor + preview (side-by-side on desktop, toggle on mobile), right backlinks
  panel. Autosave debounced ~800 ms and on blur. Wikilinks in the preview
  navigate to the target note, creating it if missing.

### Security
- Cookie: httpOnly, Secure, SameSite=Lax. JWT secret random, stored in DB,
  never committed. Argon2id for the password. Rate-limit login (e.g. 10/min/IP).
- Password is **set by the owner** via a one-time server script
  (`npm run set-password`, reads from a hidden prompt) — never typed in chat,
  never seen by Claude. The script writes only the hash.

### Deployment
- Backend runs as a `systemd` unit `dsnotes.service` (restart=always), as a
  dedicated `dsnotes` user, env from `/etc/dsnotes/dsnotes.env`
  (`DB_PATH=/var/lib/dsnotes/notes.db`, `PORT=3001`). DB dir owned by `dsnotes`
  and **excluded from deploys** so notes persist.
- nginx: add `location /api/ { proxy_pass http://127.0.0.1:3001; ... }` to the
  existing server block (keeps the certbot-managed TLS).
- One-time server bootstrap (install Node 20, create user/dirs/service, nginx
  proxy) is a documented script run once. Native module matches since the CI
  runner and the box are both linux-x64 on Node 20, so `node_modules` built in CI
  can ship as-is.
- GitHub Actions extended: build frontend **and** backend, ship both, then
  `sudo systemctl restart dsnotes`.

## What's left to the builder

- Exact editor ergonomics (toggle vs always-split on desktop; keyboard shortcuts).
- Search ranking details and excerpt generation.
- Precise rate-limit numbers and JWT expiry (sensible defaults above).
- Backup story for `notes.db` (propose a simple nightly local snapshot later).

## Open items needing the owner (not blockers to design approval)

1. You'll run two one-time commands on the server yourself: the bootstrap
   (install Node/service/nginx proxy) and `set-password`. I'll hand you both.
2. Some steps that change server security config (nginx, systemd) may be gated
   from me by the safety classifier — if so, I'll give you the exact command.
