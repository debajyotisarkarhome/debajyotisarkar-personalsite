# Notes: Sorting, Context Menu & Icons — Design

**Date:** 2026-12-09
**Area:** `src/notes/` (vault folder tree) + one small `server/` change
**Status:** Awaiting approval

## Intent & why

The vault folder tree (`FolderTree.jsx`) is the primary way to browse notes, but its
per-row controls are three cramped text buttons (`Ren` / `Mv` / `Del`) and its order is
fixed (folders first, then name). This makes rows noisy and gives no way to reorder by
recency. The goal is to make the tree feel like Obsidian's file explorer: quiet rows, a
right-click (and touch-friendly) context menu that holds every item action, a sort
control, and a consistent icon vocabulary across the sidebar.

## Goals

- A **sort control** at the top of the folder tree with the full Obsidian option set:
  Name (A→Z, Z→A), Modified time (new→old, old→new), Created time (new→old, old→new).
  The chosen sort reorders notes **and** folders at every level of the tree.
- A **context menu** per tree item (note or folder), opened by **right-click**, by a
  **hover/focus `⋯` button** on the row, and by **long-press** on touch. It holds:
  Rename, Move to…, **Duplicate** (new), Delete. Folder items get the folder-appropriate
  subset (no Duplicate for folders — see non-goals).
- **Duplicate** a note (and drawing): creates a sibling copy with a non-colliding name,
  same folder, same body, same kind.
- **Icons for everything** in the sidebar: tree toolbar (new note / drawing / folder),
  sidebar header (new note / drawing), footer (import / export / log out), row type
  glyphs, the `⋯` button, sort control, and every context-menu item. One cohesive
  inline-SVG set, theme-aware via `currentColor`, no new dependency.
- Remove the inline `Ren` / `Mv` / `Del` text buttons and the inline move `<select>`;
  their functions live in the context menu.

## Non-goals / anti-goals

- **No folder duplicate.** Deep-copying a folder's whole subtree (notes, drawings,
  attachments, nested folders) is a much larger, server-side operation. Out of scope;
  Duplicate appears only on note/drawing items. (If you want it later, it's its own task.)
- **No change to search or tag-list ordering.** Sort applies to the folder tree only.
  Search stays relevance-ranked; tag views stay newest-first, as today.
- **No icon-library dependency.** The project hand-rolls its UI; we add a small local SVG
  set, not `lucide-react` or similar.
- **No new persistence of the sort choice across reloads** beyond `localStorage` (see
  "builder's calls"): it is a view preference, not vault data.
- Drag-and-drop move is **kept** exactly as-is; the context menu's "Move to…" is an
  additional path, not a replacement.

## Constraints

- Dark theme only; colors come from the existing CSS custom properties in `notes.css`
  (`--n-text`, `--n-muted`, `--n-amber` accent, `--n-cyan`, `--n-danger`, `--n-line`).
  Icons inherit `currentColor` so they track row/hover/active/danger states.
- **Testability boundary (project convention):** pure logic (sort comparators, duplicate
  naming) goes in plain `.js` modules unit-tested by `npm test`
  (`node --test "src/notes/**/*.test.js"`). The context menu, icons, and DOM wiring are
  **not** unit-tested; they're verified by `npm run build` + an interactive browser pass.
- Accessibility floor: the menu is keyboard-operable (open with the `⋯` button or the
  `ContextMenu`/`Shift+F10` key, arrow-key navigation, `Esc` to close, focus returns to
  the row), every control has an accessible name, and `prefers-reduced-motion` is honored.
- The context menu must not trigger browser JS dialogs; delete keeps the existing
  arm-to-confirm (notes) / confirm-panel (folders) flow, just reached from the menu.

## Approaches considered

**Interaction model (decided with the user):**

1. *Menu-only, clean rows* — remove inline buttons; actions via right-click + hover `⋯` +
   long-press. ✅ **Chosen.** Matches Obsidian; works on desktop, keyboard, and touch.
2. *Keep inline buttons, add menu* — more discoverable but keeps rows busy; rejected by
   the user.

**Menu rendering:** a single app-level menu rendered in a fixed-position portal-ish layer
anchored to the pointer/row, rather than a `<menu>` nested inside each row. One open menu
at a time, positioned within the viewport. Chosen so the menu can overflow the scrolling
tree without clipping and so only one instance exists.

**Sort data for Created time:** the `/api/tree` note rows currently expose only
`updated_at`. Add `created_at` to that one SELECT and to the response object, and carry it
through `tree.js`'s note node. One-line server change; no migration (column already exists).

**Sort application:** replace `tree.js`'s hardcoded `compareNodes` with a comparator
**factory** `nodeComparator(sortKey)` that all levels use. Name sort keeps the existing
folders-before-notes + case-insensitive behavior as the default key; date keys sort notes
by the timestamp and keep folders grouped (folders have no timestamp — they sort by name
within their group, with the direction applied to notes only). Deterministic tie-breaks
preserved (case-sensitive name, then id).

## The decided design

### Server (one change)
`server/src/notes.mjs` `/api/tree`: add `created_at` to the notes SELECT and include it in
each returned note. No other endpoint changes; duplicate is built from existing endpoints.

### Pure modules (unit-tested)
- `src/notes/sort.js` — `SORT_OPTIONS` (ordered list of `{key, label}` for the control) and
  `nodeComparator(key)` returning a comparator over tree nodes. Keys:
  `name-asc`, `name-desc`, `modified-desc`, `modified-asc`, `created-desc`, `created-asc`.
  Folders always group before notes; within a group the key decides order; date keys fall
  back to name for folders and tie-break by name then id. `src/notes/sort.test.js` covers
  each key, folder/note grouping, missing-timestamp safety, and tie-breaks.
- `src/notes/duplicate.js` — `duplicateName(baseName, existingNames)` → `"<name> copy"`,
  then `"<name> copy 2"`, `"<name> copy 3"`, … choosing the first free name
  (case-insensitive compare against siblings). `src/notes/duplicate.test.js` covers the
  first copy, collision escalation, and names that already end in "copy".

### Tree (`tree.js`)
`buildTree(folders, notes, sortKey = 'name-asc')` threads `created_at` onto note nodes and
sorts every level with `nodeComparator(sortKey)`. Existing callers that pass no key keep
today's behavior. Tests updated for the new signature + a created-sort case.

### Icons (`src/notes/icons.jsx`)
A small set of stroke SVG components (16×16, `stroke="currentColor"`, `aria-hidden`):
`FilePlus`, `PenLine` (drawing), `FolderPlus`, `Folder`/`FolderOpen`, `FileText`,
`MoreHorizontal` (`⋯`), `ArrowUpDown` (sort), `Pencil` (rename), `FolderInput` (move),
`Copy` (duplicate), `Trash` (delete), `Download`/`Upload` (export/import), `LogOut`,
`ChevronRight`/`ChevronDown` (folder disclosure). Used everywhere listed under Goals.

### Context menu (`src/notes/ContextMenu.jsx`)
A controlled menu component: given an anchor (pointer coords or the `⋯` button rect) and a
list of `{icon, label, onSelect, danger?}` items, renders a positioned `role="menu"` with
keyboard support, outside-click/`Esc` to close, and viewport clamping. `FolderTree` owns
the open state (which node, where) and supplies the item list per node type. Right-click
(`onContextMenu`, `preventDefault`), the row `⋯` button, and a long-press handler on touch
all open it. Delete from the menu routes into the existing arm/confirm flows.

### Sort control
Rendered in the `ft-toolbar`: an `ArrowUpDown` icon button that opens the same
`ContextMenu` listing `SORT_OPTIONS` (current one marked). Selecting a key updates
`FolderTree` state, which re-runs `buildTree` with the key. The choice persists in
`localStorage` (`notes.sortKey`).

### Removed
Inline `Ren`/`Mv`/`Del` buttons (`rowActions`), the inline move `<select>`
(`renderMoveMenu`) and its `moving` state — replaced by the menu's "Move to…" (which
reuses the same target-folder logic in a submenu or a follow-on picker; see builder's calls).

## What's left to the builder (my calls, flag if you disagree)

- **Icon style:** Feather/Lucide-like 1.5px stroke, round caps, 16px. Monochrome.
- **Duplicate suffix:** `" copy"`, then `" copy 2"`, matching macOS Finder feel (not
  `"(1)"`). Case-insensitive collision check against siblings in the same folder.
- **"Move to…" UX:** keep the existing flat folder-list chooser (it already excludes
  invalid targets), shown as a secondary panel/submenu from the menu item rather than a
  raw `<select>`. Same `moveNode` logic underneath.
- **Sort persistence:** `localStorage` key `notes.sortKey`, defaulting to `name-asc`
  (today's order) when absent or invalid.
- **Long-press threshold:** ~500ms, cancelled on move/scroll, suppressed when a drag starts.
- **Folder menu items:** Rename, Move to…, Delete (no Duplicate).

## Files

- Create: `src/notes/sort.js`, `src/notes/sort.test.js`, `src/notes/duplicate.js`,
  `src/notes/duplicate.test.js`, `src/notes/icons.jsx`, `src/notes/ContextMenu.jsx`
- Modify: `src/notes/FolderTree.jsx` (menu + sort + icons, remove inline buttons),
  `src/notes/tree.js` + `src/notes/tree.test.js` (sortKey + created_at),
  `src/notes/NotesApp.jsx` (add `duplicateNote` action; pass `created_at` through),
  `src/notes/NoteList.jsx` (icon-ify header/footer buttons),
  `src/notes/notes.css` (menu, sort control, `⋯` button, icon sizing),
  `server/src/notes.mjs` (`created_at` in `/api/tree`)
- Maybe modify: `src/notes/ExportMenu.jsx`, `ImportDialog.jsx` trigger labels → icons
