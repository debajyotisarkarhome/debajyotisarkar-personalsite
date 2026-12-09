# Notes Sorting, Context Menu & Icons Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the Notes vault folder tree an Obsidian-style sort control, a right-click / `⋯` / long-press context menu (rename, move, duplicate, delete) replacing the inline text buttons, and a cohesive inline-SVG icon set across the whole sidebar.

**Architecture:** Pure, unit-tested logic for sorting (`sort.js`) and duplicate naming (`duplicate.js`); a reusable keyboard-accessible `ContextMenu` component and a local `icons.jsx` SVG set (both DOM, build/browser-verified); `FolderTree` rewired to use them; `NotesApp` gains a client-side `duplicateNote` action (no new endpoint); one server change adds `created_at` to `/api/tree` so created-time sort has data.

**Tech Stack:** React 18 + Vite 5 (client, ESM), Fastify 5 + better-sqlite3 (server, ESM), `node:test` for both suites. No new runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-12-09-notes-sort-context-menu-design.md`

## Global Constraints

- **Two test suites.** Client pure modules: `npm test` from repo root (`node --test "src/notes/**/*.test.js"`). Server: `npm test` from `server/` (`node --test`). A task runs the suite(s) its files belong to.
- **No new runtime dependencies.** Icons are hand-written inline SVG; no icon library.
- **Dark theme only.** Colors come from existing `notes.css` custom properties (`--n-text`, `--n-muted`, `--n-amber`, `--n-cyan`, `--n-danger`, `--n-line`, `--n-line-2`, `--n-panel`, `--n-panel-2`). Icons use `stroke="currentColor"` / `fill="none"` so they inherit row/hover/active/danger color.
- **Accessibility floor:** the context menu and sort menu are keyboard-operable (open, Arrow navigation, Enter to activate, `Esc` to close), close on outside-click, return focus to the trigger on close, give every control an accessible name (`aria-label`), and honor `prefers-reduced-motion`.
- **No browser JS dialogs** (`alert`/`confirm`/`prompt`). Delete keeps the existing arm-to-confirm (notes) and confirm-panel (folders) flows, reached from the menu.
- **Testability boundary (project convention):** pure `.js` modules are unit-tested; `.jsx` DOM/component code is **not** unit-tested — it is verified by `npm run build` succeeding plus the interactive browser pass at the end. Do not add a DOM/jsdom test harness.
- **Sort scope:** the folder tree only. Do not change search (`/api/search`) or tag-filtered list ordering.

## Review Focus

- **Long-press vs. drag-and-drop:** a long-press that becomes a drag must NOT also open the menu; a started drag cancels the pending long-press. (Task 7 — pointer handlers.)
- **Right-click suppresses the native menu** (`onContextMenu` calls `preventDefault`) on tree rows only, not elsewhere. (Task 7.)
- **Menu positioning at viewport edges and inside the scrolling tree:** the menu clamps within the viewport and is not clipped by the tree's scroll container. (Task 6.)
- **Duplicate of a drawing:** the copy keeps `.excalidraw` kind and the full scene body; name-collision escalates correctly when `" copy"` already exists. (Tasks 3 + 7.)
- **Date sort with missing/equal timestamps:** notes with absent or equal `created_at`/`updated_at` keep a stable, deterministic order, and folders (which have no timestamp) stay grouped before notes ordered by name. (Tasks 2 + 4.)

---

### Task 1: Server — expose `created_at` in `/api/tree`

**Files:**
- Modify: `server/src/notes.mjs` (the `GET /api/tree` handler, ~line 295-301)
- Test: `server/test/folders.test.mjs` (update the existing key assertion + add one)

**Interfaces:**
- Produces: each note in the `/api/tree` response gains a numeric `created_at` field, alongside the existing `id, name, folder, rel_path, updated_at`.

- [ ] **Step 1: Update the existing key-set assertion to fail first**

In `server/test/folders.test.mjs`, the first test asserts the note's keys. Change the expected set to include `created_at`:

```js
assert.deepEqual(
  Object.keys(tree.notes[0]).sort(),
  ['created_at', 'folder', 'id', 'name', 'rel_path', 'updated_at'],
)
```

Add, in the same test, after creating note `N`:

```js
assert.equal(typeof tree.notes[0].created_at, 'number')
```

- [ ] **Step 2: Run the server suite to watch it fail**

Run: `cd server && npm test`
Expected: FAIL — the tree note has no `created_at` key yet.

- [ ] **Step 3: Add `created_at` to the `/api/tree` notes query and response**

In the `GET /api/tree` handler, change the notes SELECT to
`SELECT id, name, folder, rel_path, created_at, updated_at FROM notes ORDER BY rel_path`.
The handler returns the rows directly (`.all()`), so the new column flows through; confirm no explicit field-picking drops it.

- [ ] **Step 4: Run the server suite to watch it pass**

Run: `cd server && npm test`
Expected: PASS, whole server suite green.

- [ ] **Step 5: Commit**

```bash
git add server/src/notes.mjs server/test/folders.test.mjs
git commit -m "feat(notes-server): include created_at in /api/tree"
```

---

### Task 2: Pure sort module

**Files:**
- Create: `src/notes/sort.js`
- Test: `src/notes/sort.test.js`

**Interfaces:**
- Produces:
  - `SORT_OPTIONS`: ordered array of `{ key, label }` for the sort control, exactly:
    `name-asc` "Name (A → Z)", `name-desc` "Name (Z → A)",
    `modified-desc` "Modified (new → old)", `modified-asc` "Modified (old → new)",
    `created-desc` "Created (new → old)", `created-asc` "Created (old → new)".
  - `nodeComparator(key)`: returns `(a, b) => number`, a comparator over tree nodes of
    shape `{ type:'folder'|'note', name, id?, updated_at?, created_at? }`.
- Consumed by: `tree.js` (Task 4), `FolderTree.jsx` (Task 7).

**Comparator rules (pin all in tests):**
- Folders always sort before notes, for every key.
- `name-asc` / `name-desc`: both folders and notes compared by name in that direction, case-insensitive, then case-sensitive, then (notes) by `id`.
- Date keys (`modified-*`, `created-*`): **folders** among themselves always by `name-asc`; **notes** by the timestamp (`updated_at` for modified, `created_at` for created) in the key's direction, tie-broken by name-asc then `id`.
- A missing/undefined timestamp is treated as `0` so ordering stays deterministic.

- [ ] **Step 1: Write the failing tests**

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SORT_OPTIONS, nodeComparator } from './sort.js'

const folder = (name) => ({ type: 'folder', name })
const note = (name, id, u, c) => ({ type: 'note', name, id, updated_at: u, created_at: c })

test('SORT_OPTIONS lists the six keys in order', () => {
  assert.deepEqual(SORT_OPTIONS.map((o) => o.key),
    ['name-asc', 'name-desc', 'modified-desc', 'modified-asc', 'created-desc', 'created-asc'])
})

test('name-asc: folders before notes, case-insensitive', () => {
  const xs = [note('zeta', 'n1'), folder('Beta'), note('Alpha', 'n2'), folder('alpha')]
  xs.sort(nodeComparator('name-asc'))
  assert.deepEqual(xs.map((n) => n.name), ['alpha', 'Beta', 'Alpha', 'zeta'])
})

test('name-desc reverses within each group, folders still first', () => {
  const xs = [note('a', 'n1'), note('b', 'n2'), folder('x'), folder('y')]
  xs.sort(nodeComparator('name-desc'))
  assert.deepEqual(xs.map((n) => n.name), ['y', 'x', 'b', 'a'])
})

test('modified-desc orders notes by updated_at, folders by name', () => {
  const xs = [note('old', 'n1', 10, 1), folder('B'), note('new', 'n2', 20, 2), folder('A')]
  xs.sort(nodeComparator('modified-desc'))
  assert.deepEqual(xs.map((n) => n.name), ['A', 'B', 'new', 'old'])
})

test('created-asc orders notes by created_at ascending', () => {
  const xs = [note('second', 'n1', 99, 20), note('first', 'n2', 1, 10)]
  xs.sort(nodeComparator('created-asc'))
  assert.deepEqual(xs.map((n) => n.name), ['first', 'second'])
})

test('missing timestamp treated as 0, ties stable by name then id', () => {
  const xs = [note('b', 'n2'), note('a', 'n1'), note('a', 'n0')]
  xs.sort(nodeComparator('modified-desc'))
  assert.deepEqual(xs.map((n) => n.id), ['n0', 'n1', 'n2'])
})
```

- [ ] **Step 2: Run to watch it fail** — `npm test` → FAIL (module missing).
- [ ] **Step 3: Implement `SORT_OPTIONS` and `nodeComparator(key)`** in `src/notes/sort.js` per the rules above.
- [ ] **Step 4: Run to watch it pass** — `npm test` → PASS, whole client suite green.
- [ ] **Step 5: Commit**

```bash
git add src/notes/sort.js src/notes/sort.test.js
git commit -m "feat(notes): add sort options and node comparator"
```

---

### Task 3: Pure duplicate-naming module

**Files:**
- Create: `src/notes/duplicate.js`
- Test: `src/notes/duplicate.test.js`

**Interfaces:**
- Produces: `duplicateName(baseName, existingNames)` → string. Appends `" copy"`, then
  `" copy 2"`, `" copy 3"`, … returning the first name not already in `existingNames`
  (compared case-insensitively). Consumed by `NotesApp.duplicateNote` (Task 7).

- [ ] **Step 1: Write the failing tests**

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { duplicateName } from './duplicate.js'

test('first duplicate appends " copy"', () => {
  assert.equal(duplicateName('Note', []), 'Note copy')
  assert.equal(duplicateName('Note', ['Note']), 'Note copy')
})
test('collisions escalate with a number', () => {
  assert.equal(duplicateName('Note', ['Note', 'Note copy']), 'Note copy 2')
  assert.equal(duplicateName('Note', ['Note', 'Note copy', 'Note copy 2']), 'Note copy 3')
})
test('existing-name match is case-insensitive', () => {
  assert.equal(duplicateName('Note', ['note copy']), 'Note copy 2')
})
test('a name already ending in copy just gets another copy', () => {
  assert.equal(duplicateName('Note copy', ['Note copy']), 'Note copy copy')
})
```

- [ ] **Step 2: Run to watch it fail** — `npm test` → FAIL.
- [ ] **Step 3: Implement `duplicateName`** in `src/notes/duplicate.js`.
- [ ] **Step 4: Run to watch it pass** — `npm test` → PASS.
- [ ] **Step 5: Commit**

```bash
git add src/notes/duplicate.js src/notes/duplicate.test.js
git commit -m "feat(notes): add duplicate-name helper"
```

---

### Task 4: `tree.js` — sort key parameter + `created_at` passthrough

**Files:**
- Modify: `src/notes/tree.js`
- Test: `src/notes/tree.test.js`

**Interfaces:**
- Consumes: `nodeComparator` from `sort.js` (Task 2).
- Produces: `buildTree(folders = [], notes = [], sortKey = 'name-asc')`. Note nodes now
  carry `created_at` (from the input note). With `sortKey` omitted or `'name-asc'`,
  ordering is identical to today (folders first, name-insensitive) so existing callers and
  tests are unaffected. Every level sorts with `nodeComparator(sortKey)`.

- [ ] **Step 1: Add failing tests** to `tree.test.js`:
  - A note node exposes `created_at` from its input.
  - `buildTree(folders, notes, 'modified-desc')` orders sibling notes by `updated_at` desc.
  - Existing default-order tests still pass (run them).

```js
// sketch — follow the file's existing style/imports
test('note nodes carry created_at', () => {
  const t = buildTree([], [{ id: 'a', name: 'N', folder: '', rel_path: 'N.md', updated_at: 5, created_at: 3 }])
  assert.equal(t[0].created_at, 3)
})
test('buildTree honors modified-desc', () => {
  const notes = [
    { id: 'a', name: 'old', folder: '', rel_path: 'old.md', updated_at: 1, created_at: 1 },
    { id: 'b', name: 'new', folder: '', rel_path: 'new.md', updated_at: 9, created_at: 1 },
  ]
  assert.deepEqual(buildTree([], notes, 'modified-desc').map((n) => n.name), ['new', 'old'])
})
```

- [ ] **Step 2: Run to watch the new ones fail** — `npm test` → FAIL on the new cases only.
- [ ] **Step 3: Implement:** add the `sortKey` param, replace the inline `compareNodes`/`sortRec` with `nodeComparator(sortKey)` applied recursively, and copy `created_at` onto note nodes.
- [ ] **Step 4: Run to watch all pass** — `npm test` → PASS, whole client suite green (confirms existing tree tests survive).
- [ ] **Step 5: Commit**

```bash
git add src/notes/tree.js src/notes/tree.test.js
git commit -m "feat(notes): sort tree by key and carry created_at"
```

---

### Task 5: Inline-SVG icon set

**Files:**
- Create: `src/notes/icons.jsx`

**Interfaces:**
- Produces: named React components, one per glyph, each rendering a 16×16 `<svg>` with
  `fill="none"`, `stroke="currentColor"`, `strokeWidth={1.5}`, round caps/joins,
  `aria-hidden="true"`, and spreading `...props` so callers can add `className`.
  Components (Feather/Lucide-equivalent glyphs): `IconFilePlus`, `IconPen`,
  `IconFolderPlus`, `IconFolder`, `IconFolderOpen`, `IconFile`, `IconMore` (horizontal
  three-dot), `IconSort` (up/down arrows), `IconRename` (pencil), `IconMove`
  (folder-input / arrow-into-folder), `IconCopy`, `IconTrash`, `IconImport` (download-to-
  tray), `IconExport` (upload-from-tray), `IconLogout`, `IconChevronRight`,
  `IconChevronDown`. Consumed by Tasks 7 and 8.

- [ ] **Step 1: Implement** `src/notes/icons.jsx` with the components above. Reproduce the standard Feather path data for each named glyph; keep them visually consistent (same 24-unit viewBox scaled to 16, same stroke).
- [ ] **Step 2: Verify the build compiles**

Run: `npm run build`
Expected: build succeeds (the module is syntactically valid and exports the components). It is not yet imported anywhere, so this only proves it compiles.

- [ ] **Step 3: Commit**

```bash
git add src/notes/icons.jsx
git commit -m "feat(notes): add inline SVG icon set"
```

---

### Task 6: `ContextMenu` component

**Files:**
- Create: `src/notes/ContextMenu.jsx`
- Modify: `src/notes/notes.css` (menu styles only)

**Interfaces:**
- Produces: `export default function ContextMenu({ anchor, items, onClose })`.
  - `anchor`: `{ x, y }` viewport coordinates where the menu's top-left should appear
    (right-click uses the pointer; the `⋯` button passes its bottom-left rect corner).
  - `items`: array of `{ key, label, icon, onSelect, danger?, disabled? }`. Rendered as
    `role="menuitem"` buttons with the icon left of the label.
  - `onClose()`: called on `Esc`, outside pointer-down, or after an item is activated.
  - Behavior: renders at `position: fixed`, **clamps** so the menu stays fully within the
    viewport (flip/shift up or left near edges); `role="menu"`; focuses the first item on
    open; ArrowUp/ArrowDown move focus (wrapping); Enter/Space activate; `Esc` and
    outside pointer-down close; activating an item calls its `onSelect` then `onClose`.
    Honors `prefers-reduced-motion` for any open transition.
- Consumed by: `FolderTree.jsx` (Task 7).

- [ ] **Step 1: Implement** `ContextMenu.jsx` with the interface and behavior above (a `useEffect` wiring document `pointerdown`/`keydown` listeners while open; a `ref` + `useLayoutEffect` to measure and clamp position).
- [ ] **Step 2: Add menu CSS** to `notes.css`: a `.notes-menu` surface (background `--n-panel-2`, border `--n-line-2`, rounded, shadow), `.notes-menu-item` rows (icon + label, hover uses `--n-panel`, `:focus-visible` ring, `.is-danger` uses `--n-danger`), compact sizing. Reduced-motion: no transform/opacity animation.
- [ ] **Step 3: Verify the build compiles**

Run: `npm run build`
Expected: build succeeds. (Not yet mounted anywhere.)

- [ ] **Step 4: Commit**

```bash
git add src/notes/ContextMenu.jsx src/notes/notes.css
git commit -m "feat(notes): add accessible ContextMenu component"
```

---

### Task 7: FolderTree + NotesApp — menu, sort, duplicate, icons; remove inline buttons

**Files:**
- Modify: `src/notes/FolderTree.jsx`, `src/notes/NotesApp.jsx`, `src/notes/notes.css`

**Interfaces:**
- Consumes: `nodeComparator`/`SORT_OPTIONS` (Task 2), `duplicateName` (Task 3),
  `buildTree(…, sortKey)` (Task 4), icon components (Task 5), `ContextMenu` (Task 6).
- Produces (in `NotesApp.treeActions`): `duplicateNote(node)` — reads the source note via
  `api.getNote(node.id)`, computes a non-colliding name with `duplicateName` against the
  sibling names in the same folder, creates the copy with the same `folder` and `kind`
  (`'drawing'` when `isDrawingPath(node.rel_path)`, else default), writes the original
  body into the new note, refreshes, and opens the copy. Uses the existing `mutate`
  wrapper.

**Behavior to build in `FolderTree`:**
- Remove `rowActions` (the `Ren`/`Mv`/`Del` buttons), `renderMoveMenu`'s raw `<select>`,
  and the `moving` state. Keep drag-and-drop, rename inline input, delete arm/confirm, and
  the create flow.
- Each row opens one `ContextMenu` via: `onContextMenu` (right-click, `preventDefault`), a
  per-row hover/focus `⋯` icon button (`IconMore`), and long-press on touch (~500 ms,
  cancelled if a drag starts or the pointer moves/scrolls). Only one menu open at a time;
  store `{ node, x, y }` in state.
- Menu items by type — **note:** Rename, Move to…, Duplicate, Delete (danger); **folder:**
  Rename, Move to…, Delete (danger). "Rename" enters the existing inline rename; "Delete"
  enters the existing arm (note) / confirm-panel (folder) flow; "Duplicate" calls
  `actions.duplicateNote(node)`; "Move to…" opens the folder-target chooser.
- "Move to…" chooser: reuse the existing valid-target logic (`collectFolders` minus the
  node's own subtree). Present it as a second `ContextMenu` (a submenu listing target
  folders, current one marked) rather than a `<select>`; selecting a target calls the
  existing `moveNode(node, target)`.
- Sort control in `ft-toolbar`: an `IconSort` button that opens a `ContextMenu` listing
  `SORT_OPTIONS` (current key marked with a check/active style). Selecting sets `sortKey`
  state; `nodes` is computed `buildTree(tree.folders, tree.notes, sortKey)`. Persist
  `sortKey` to `localStorage` under `notes.sortKey`; initialise from it, falling back to
  `name-asc` when absent or not a known key.
- Icon-ify the toolbar create buttons: `+ Note` → `IconFilePlus`, `+ Draw` → `IconPen`,
  `+ Folder` → `IconFolderPlus`. Folder disclosure glyph uses `IconChevronRight`/`Down`;
  the note glyph uses `IconFile`, drawings `IconPen`; folders `IconFolder`/`IconFolderOpen`.
  Keep accessible names on every control.

- [ ] **Step 1: Add `duplicateNote` to `NotesApp.treeActions`** per the interface above.
- [ ] **Step 2: Rewire `FolderTree`** — remove inline buttons/select/`moving`; add the
  `⋯` button, right-click, and long-press openers; render the per-node `ContextMenu`;
  build the move submenu; add the sort control with `localStorage` persistence; swap text
  for icons; compute `nodes` with `sortKey`.
- [ ] **Step 3: Add CSS** to `notes.css` for the `⋯` button (reuse the `.ft-actions`
  hover/focus-reveal pattern), the sort button, active/checked menu item, and icon sizing
  in rows/toolbar. Remove now-dead `.ft-act`/`.ft-move-select` rules if unused.
- [ ] **Step 4: Verify the build**

Run: `npm run build`
Expected: build succeeds with no unresolved imports or unused-binding errors.

- [ ] **Step 5: Commit**

```bash
git add src/notes/FolderTree.jsx src/notes/NotesApp.jsx src/notes/notes.css
git commit -m "feat(notes): context menu, sort control, duplicate, tree icons"
```

---

### Task 8: Sidebar chrome icons (header, footer, import/export)

**Files:**
- Modify: `src/notes/NoteList.jsx`, `src/notes/ExportMenu.jsx`, `src/notes/ImportDialog.jsx`
  (trigger label only), `src/notes/notes.css`

**Interfaces:**
- Consumes: icon components (Task 5).

**Behavior:**
- `NoteList` header: `+ Draw` → `IconPen`, `+ New` → `IconFilePlus` (keep short visible
  labels or tooltips; keep `title`/`aria-label`). Footer: `Import` → `IconImport`,
  `Log out` → `IconLogout`.
- `ExportMenu`: the trigger button gets `IconExport` (keep its existing menu behavior and
  accessible name).
- `ImportDialog`: only if it owns a visible trigger label here; otherwise leave its dialog
  internals alone.
- CSS: a shared `.notes-btn` icon alignment rule (icon + optional label, centered), sizing
  consistent with Task 7.

- [ ] **Step 1: Icon-ify** the header, footer, and export/import triggers as above, keeping every accessible name.
- [ ] **Step 2: Add/adjust CSS** for icon-bearing `.notes-btn`s.
- [ ] **Step 3: Verify the build**

Run: `npm run build`
Expected: build succeeds.

- [ ] **Step 4: Commit**

```bash
git add src/notes/NoteList.jsx src/notes/ExportMenu.jsx src/notes/ImportDialog.jsx src/notes/notes.css
git commit -m "feat(notes): icons for sidebar header, footer, import/export"
```

---

## Final verification (whole-branch, after Task 8)

- `npm test` (root) and `cd server && npm test` both green.
- `npm run build` green.
- Interactive browser pass on a local stack: sort control cycles all six orders and
  reorders the tree; right-click / `⋯` / long-press (emulated) each open the menu; rename,
  move (submenu), duplicate (note **and** drawing, with name escalation), and delete all
  work from the menu; drag-and-drop still moves; every sidebar control shows its icon and
  keeps its accessible name; keyboard-only open/navigate/activate/close works and focus
  returns; `localStorage` remembers the sort across reload.
