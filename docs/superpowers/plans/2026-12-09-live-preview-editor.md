# Obsidian-style Live Preview Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the notes markdown editor's Write/Preview toggle with a single seamless Obsidian-style **Live Preview** surface — markdown renders inline as you type, and the raw syntax reveals only on the line/selection the cursor is on.

**Architecture:** Swap the `<textarea>` in `Editor.jsx` for a CodeMirror 6 editor. A `ViewPlugin` walks the Lezer-markdown syntax tree and builds a `DecorationSet` that (a) hides the markdown markers and styles/replaces the content for each construct, and (b) *skips* any construct whose range overlaps the current selection/cursor line, so raw syntax reveals there for editing (the Obsidian Live Preview mechanic). Interactive constructs (task checkboxes, links, wikilinks, tags, images) are CM6 widgets wired back to the app's existing resolver (`resolve.js`), task-toggle (`toggleTask`), and open-note/attachment callbacks. Autosave, title, save-state, delete, mobile layout and theme are preserved. Drawings (`DrawingEditor`) are untouched.

**Tech Stack:** CodeMirror 6 (`@codemirror/state`, `@codemirror/view`, `@codemirror/commands`, `@codemirror/language`, `@codemirror/lang-markdown`, `@lezer/markdown`, `@lezer/highlight`), React 18, Vite 5. Reuses existing `src/notes/resolve.js` and `src/notes/markdown.js` helpers.

**Spec:** No separate design doc — the requester opted out of the design-question phase ("make it exactly like obsidian"); the design decisions are recorded in Global Constraints and each task's Interfaces, as the controller's calls.

## Global Constraints

- **Live Preview is the only markdown editing mode.** The Write/Preview toggle is removed (this is the explicit ask — the toggle is what the user disliked). No separate source/reading toggle in v1. The frontmatter `Properties` panel is kept.
- **Cursor-reveal is per block line.** A construct renders decorated unless the selection (any range) intersects the line(s) it occupies; then it shows raw source. Empty-selection cursor counts as intersecting the line it is on.
- **Autosave contract unchanged.** The editor calls `onChange({ body })` on every document change; debouncing/persistence stays in `NotesApp` exactly as today. No new save path.
- **No `innerHTML` of untrusted content.** Widgets build DOM via `document.createElement`/`textContent`, never by assigning raw markdown-derived strings to `innerHTML`. Any URL used in an `href`/`src` passes a shared `safeUrl()` guard: allow relative paths, `http(s):`, `mailto:`; allow `data:image/*` only for image `src`; reject everything else (notably `javascript:`).
- **Reuse, don't fork, link semantics.** Wikilink/link/image/attachment resolution reuses `resolveLink`/`resolveAttachment` and the `cleanPath`/`attachmentRel`/`IMAGE_EXT` logic from `markdown.js`. Shared pieces the editor needs are exported from a small `src/notes/linksem.js` module that `markdown.js` also imports (DRY — one source of truth for link semantics), or imported directly from `markdown.js` if already exported. No second divergent copy.
- **Task checkboxes toggle source.** Clicking a checkbox widget calls back to toggle the index-th task in the source via the existing `toggleTask(body, index)`; the index is document-order over non-fenced lines, identical to `toggleTask`'s own counting.
- **Theme + mobile parity.** Dark theme using the existing CSS vars (`--n-amber #f2a341`, `--n-cyan #53c6e6`, and the editor's existing background/foreground vars). Works in the mobile master-detail layout (the editor fills the center pane; no horizontal overflow).
- **Drawings untouched.** Only the markdown `Editor.jsx` path changes; `DrawingEditor.jsx` and routing are unaffected.
- **Testability boundary.** CM6 view/decoration code is DOM-bound and this repo has only `node --test` (no jsdom — do not add one). Pure helpers (cursor-range intersection, url sanitizer, task-index mapping, link-target cleaning) are unit-tested (TDD). The editor itself is verified by a clean build (CM6 in its own chunk) plus a browser pass. This mirrors the established `DrawingEditor` boundary.
- **Commit attribution** (every commit body): `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>` then `Claude-Session: https://claude.ai/code/session_011t9L79fYz9FM5oAvarbWjW`.

## Review Focus

- **Cursor on a decorated line** → the raw markdown for that construct is shown and editable (not swallowed by the widget), and leaving the line re-renders it. *(Helper tested in Task 2; behavior in the browser pass.)*
- **A `javascript:` or `data:text/html` URL in a link/image** → never becomes a live `href`/`src`; it renders inert. *(safeUrl tested in Task 5.)*
- **Task checkbox index vs. fenced code** → a `- [ ]` inside a ```fence``` does not shift the toggled index; clicking the 2nd real checkbox toggles the 2nd real source task. *(Index mapping tested in Task 4.)*
- **Large body (hundreds of KB) / many constructs** → decorations build over the visible viewport without freezing (use CM6's viewport-aware decoration building, not whole-doc on every keystroke). *(Browser pass; note in Task 2.)*
- **Wikilink click** → resolves via `resolveLink` and opens the target note/drawing; an unresolved `[[Name]]` renders in the unresolved style and does not navigate. *(Resolution reused from Task 5; open wired in Task 7.)*

---

### Task 1: CodeMirror 6 editor shell (source-only drop-in)

**Files:**
- Create: `src/notes/MarkdownEditor.jsx`
- Modify: `package.json` (CM6 deps), `src/notes/Editor.jsx` (use `MarkdownEditor` in place of the `<textarea>`; keep the Preview pane for now)
- Modify: `src/notes/notes.css` (editor host sizing)

**Interfaces:**
- Produces: `MarkdownEditor` props `{ value, onChange, onBlur, placeholder }`. Mounts a CM6 `EditorView` with the markdown language, a dark theme, line wrapping, and the placeholder. `onChange(nextBody)` fires on doc changes (plain string, matching the old `textarea` `onChange(e.target.value)` contract so `Editor.jsx` wiring is a drop-in). External `value` changes (switching notes) reset the doc only when they differ from the current doc (guard against cursor-reset loops).

- [ ] Step 1: `npm install` the CM6 packages (pin current 6.x; confirm they resolve with `vite 5` + `react 18`).
- [ ] Step 2: Build `MarkdownEditor.jsx` — a CM6 view in a `useRef` host; create the `EditorState` once per mounted note; reconfigure/`dispatch` on external `value` change; call `onChange` from an `EditorView.updateListener`. No Live Preview decorations yet — this is a plain source editor.
- [ ] Step 3: In `Editor.jsx`, replace the `<textarea className="notes-textarea">` with `<MarkdownEditor .../>`, keeping the existing Preview pane and toggle in place for this task (removed in Task 7).
- [ ] Step 4: Verify. `npm run build` succeeds and CM6 lands in its own/shared chunk, not ballooning the main entry. Typing autosaves (manual note in report for the browser pass). Full client suite stays green.
- [ ] Step 5: Commit.

---

### Task 2: Live Preview engine + inline emphasis

**Files:**
- Create: `src/notes/livepreview/engine.js` (pure helpers) + `src/notes/livepreview/engine.test.js`
- Create: `src/notes/livepreview/livePreview.js` (the CM6 extension)
- Modify: `src/notes/MarkdownEditor.jsx` (add the extension)

**Interfaces:**
- Produces:
  - `rangesIntersect(selRanges, from, to): boolean` — true if any selection range (each `{from,to}`) overlaps `[from,to]` inclusive, so an empty cursor at a boundary counts. (Pure, tested.)
  - `livePreview(opts)` — a CM6 extension: a `ViewPlugin` that, on `update.docChanged || update.selectionSet || update.viewportChanged`, rebuilds a `DecorationSet` by iterating the syntax tree over the **visible ranges** only. For each supported node, it adds decorations UNLESS `rangesIntersect(view.state.selection.ranges, nodeLineFrom, nodeLineTo)`.
  - This task handles inline emphasis: `StrongEmphasis` (`**`/`__`), `Emphasis` (`*`/`_`), `Strikethrough` (`~~`), `InlineCode` (`` ` ``). Marker characters get a hidden/replace decoration; the content gets a `mark` decoration (`cm-strong`, `cm-em`, `cm-strike`, `cm-code`).

- [ ] Step 1: Write `engine.test.js` for `rangesIntersect` (overlap, touching boundary, disjoint, empty-cursor-on-line). Run RED.
- [ ] Step 2: Implement `rangesIntersect`. Run GREEN.
- [ ] Step 3: Implement `livePreview` with the viewport-aware tree walk + the reveal rule, wired for inline emphasis only. Marker-hide via `Decoration.replace({})`; content style via `Decoration.mark`.
- [ ] Step 4: Add `livePreview()` to `MarkdownEditor`. Verify build + that typing `**bold**` shows bold with markers hidden, and clicking into it reveals `**` (browser-pass note). Full suite green.
- [ ] Step 5: Commit.

---

### Task 3: Block constructs

**Files:** Modify `src/notes/livepreview/livePreview.js`, `src/notes/notes.css`; extend `engine.test.js` if new pure helpers are added.

**Interfaces:** Consumes Task 2's engine. Adds, with the same reveal-on-cursor rule:
- `ATXHeading1..6` → line decoration `cm-h1..6` (size/weight via CSS) + hide the leading `#`s and the space off-cursor.
- `Blockquote` → `cm-blockquote` line style + hide the `>` markers off-cursor.
- `HorizontalRule` → replace the line with a styled rule widget off-cursor.
- `BulletList`/`OrderedList` item markers → render a styled bullet/number off-cursor (hide the raw `-`/`1.`), preserving indentation.
- `FencedCode`/`CodeBlock` → `cm-codeblock` background block; hide the ```` ``` ```` fence lines' punctuation off-cursor (keep the language label). Syntax highlighting of the code is deferred to Task 6.

- [ ] Step 1: Implement each block construct's decoration. (Line decorations via `Decoration.line`.)
- [ ] Step 2: CSS for `cm-h1..6`, `cm-blockquote`, bullets, codeblock.
- [ ] Step 3: Verify build + suite green; browser-pass note (headings/lists/quotes render, reveal on cursor).
- [ ] Step 4: Commit.

---

### Task 4: Interactive task checkboxes

**Files:** Create `src/notes/livepreview/tasks.js` + `tasks.test.js`; modify `livePreview.js`.

**Interfaces:**
- Produces: `taskIndexAt(doc, lineNumber): number | null` — the document-order index (over non-fenced lines, matching `toggleTask`) of the task on `lineNumber`, or null if that line is not a task. (Pure, tested against the same fixtures as `toggleTask`.)
- A checkbox **widget** replaces the `[ ]`/`[x]` marker (off-cursor): a real `<input type="checkbox">` whose `change` handler calls `opts.onToggleTask(index)`; `MarkdownEditor` forwards that to `NotesApp`, which does `onChange({ body: toggleTask(body, index) })`. On the cursor line, raw `- [ ]` shows.

- [ ] Step 1: `tasks.test.js` — `taskIndexAt` returns 0,1,… for successive task lines, null for non-task and for a `[ ]` inside a fence, and matches `toggleTask`'s counting on a shared fixture. RED.
- [ ] Step 2: Implement `taskIndexAt`. GREEN.
- [ ] Step 3: Checkbox widget + `onToggleTask` wiring through `MarkdownEditor` prop.
- [ ] Step 4: Verify build + suite; browser-pass note (click toggles the right source task, persists).
- [ ] Step 5: Commit.

---

### Task 5: Links, wikilinks, tags + URL safety

**Files:** Create `src/notes/linksem.js` (+ `linksem.test.js`) by extracting the shared helpers from `markdown.js` (`cleanPath`, `isAbsoluteUrl`, `IMAGE_EXT`, `hasExt`, `attachmentRel`) and a new `safeUrl(url, { allowDataImage })`; modify `markdown.js` to import them (no behavior change there); modify `livePreview.js`.

**Interfaces:**
- Produces:
  - `safeUrl(url, opts)` — returns the url if allowed (relative, `http(s):`, `mailto:`, and `data:image/*` when `allowDataImage`), else `null`. (Pure, tested incl. `javascript:` and `data:text/html` rejection.)
  - Widgets/marks for: `Link` `[text](url)` and autolinks → clickable `<a>` (external `target=_blank rel=noopener`, internal via `opts.resolveNoteHref`); `[[Target]]`/`[[Target|alias]]` (parsed from the markdown source slice — Lezer doesn't model wikilinks, so detect them with the same regex `markdown.js` uses) → `cm-wikilink` resolved/unresolved via `resolveLink(target, fromPath, noteIndex)`, click calls `opts.onOpenNote(id)`; `#tag` → `cm-tag`, click calls `opts.onTag(tag)`. All off-cursor; raw on cursor.
- Consumes: `opts` now carries `noteIndex`, `fromPath`, `resolveNoteHref`, `onOpenNote`, `onTag` (supplied in Task 7).

- [ ] Step 1: Extract helpers into `linksem.js`; update `markdown.js` imports; run the FULL client suite to prove `markdown.test.js` still passes (no behavior change). Add `linksem.test.js` for `safeUrl` (RED → implement → GREEN).
- [ ] Step 2: Implement link/wikilink/tag decorations in `livePreview.js` using `linksem` + `resolve.js`.
- [ ] Step 3: Verify build + suite; browser-pass note (wikilink opens note; external link safe; bad URL inert).
- [ ] Step 4: Commit.

---

### Task 6: Images, embeds, tables, code highlighting

**Files:** Modify `src/notes/livepreview/livePreview.js`, `notes.css`; `package.json` only if a highlight package is needed.

**Interfaces:** Consumes Task 5's `safeUrl`/`attachmentRel` and `opts.attachmentUrl`. Adds (reveal-on-cursor):
- `Image` `![alt](url)` and `![[embed.ext]]` → inline `<img>` widget with `safeUrl`'d src (via `attachmentUrl` for vault-relative), honoring the `|w` / `|wxh` size hint; `![[note]]` → a wikilink. Missing attachment → an inert "missing" marker.
- `Table` → a rendered `<table>` widget off-cursor; raw pipe-table on cursor lines.
- Fenced code → syntax highlighting via `@codemirror/language`'s highlighter and `lang-markdown`'s nested languages (best-effort; plain styled block is an acceptable fallback — state which in the report).

- [ ] Step 1: Implement image/embed widgets (sanitized), table rendering, code highlighting.
- [ ] Step 2: CSS for images, tables, highlighted code.
- [ ] Step 3: Verify build + suite; browser-pass note.
- [ ] Step 4: Commit.

---

### Task 7: Wire into the app; remove the Write/Preview toggle

**Files:** Modify `src/notes/Editor.jsx`, `src/notes/NotesApp.jsx`, `src/notes/notes.css`.

**Interfaces:** Consumes all prior tasks. `Editor.jsx` renders `MarkdownEditor` as the single surface (no `.notes-editor-toggle`, no second preview pane, no `mobileView` write/preview state for notes). `NotesApp` passes the live-preview `opts`: `noteIndex` (the existing `buildNoteIndex` result), `fromPath` (active note `rel_path`), `resolveNoteHref`, `attachmentUrl`, `onOpenNote` (existing open-by-id), `onTag` (existing tag filter), `onToggleTask` (→ `onChange({ body: toggleTask(body, i) })`). The `Properties` (frontmatter) panel stays above the editor. The old `renderMarkdown`/`previewHtml`/`onPreviewClick` note path is removed (kept only if still used elsewhere — verify; drawings don't use it).

- [ ] Step 1: Rewire `Editor.jsx` + `NotesApp.jsx`; delete the toggle and dead preview wiring for notes.
- [ ] Step 2: Mobile + theme pass in CSS (editor fills the pane; no overflow; caret/selection colors on-theme).
- [ ] Step 3: Verify full client suite + `npm run build` (CM6 chunk intact). Confirm drawings still route to `DrawingEditor` unchanged.
- [ ] Step 4: Commit.

---

### Task 8: Browser pass + final polish

**Files:** none required (fixes as needed).

- [ ] Step 1: Interactive browser pass (local stack): type markdown and watch each construct render live; move the cursor onto a construct and confirm raw syntax reveals and is editable; toggle a task checkbox; click a wikilink (opens target) and an external link; render an image and a table; confirm autosave + reopen; confirm the markdown-notes path and drawings are both intact; check mobile width + theme.
- [ ] Step 2: Address any Critical/Important polish from the pass.
- [ ] Step 3: Commit.
