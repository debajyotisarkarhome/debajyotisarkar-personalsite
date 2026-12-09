// Task-list helpers for the Live Preview editor.
//
// `taskIndexAt` MUST count exactly like `toggleTask` in ../markdown.js (same
// fence rule, same task regex), because the checkbox toggles by that index.

const FENCE_RE = /^\s*(```|~~~)/
const TASK_RE = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/

// Document-order index of the task on 1-based `lineNumber`, or null if that
// line is not a (non-fenced) task. `doc` is a string or a CodeMirror Text.
export function taskIndexAt(doc, lineNumber) {
  const lines = String(doc ?? '').split('\n')
  let inFence = false
  let count = -1
  for (let i = 0; i < lines.length; i++) {
    if (FENCE_RE.test(lines[i])) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    if (TASK_RE.test(lines[i])) {
      count += 1
      if (i + 1 === lineNumber) return count
    }
    if (i + 1 >= lineNumber) return null
  }
  return null
}
