import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { taskIndexAt } from './tasks.js'
import { toggleTask } from '../markdown.js'

const DOC = [
  '# Title', // 1
  '- [ ] one', // 2
  '- [x] two', // 3
  'plain', // 4
  '```', // 5
  '- [ ] in fence', // 6
  '```', // 7
  '  1. [ ] three', // 8
  '* not a task', // 9
  '- [X] four', // 10
].join('\n')

describe('taskIndexAt', () => {
  it('numbers task lines in document order', () => {
    assert.equal(taskIndexAt(DOC, 2), 0)
    assert.equal(taskIndexAt(DOC, 3), 1)
    assert.equal(taskIndexAt(DOC, 8), 2)
    assert.equal(taskIndexAt(DOC, 10), 3)
  })

  it('returns null for non-task lines and for tasks inside a fence', () => {
    assert.equal(taskIndexAt(DOC, 1), null)
    assert.equal(taskIndexAt(DOC, 4), null)
    assert.equal(taskIndexAt(DOC, 6), null)
    assert.equal(taskIndexAt(DOC, 9), null)
    assert.equal(taskIndexAt(DOC, 99), null)
  })

  it('matches toggleTask: toggling index k flips exactly the k-th task line', () => {
    const lines = DOC.split('\n')
    for (let n = 1; n <= lines.length; n++) {
      const k = taskIndexAt(DOC, n)
      if (k === null) continue
      const out = toggleTask(DOC, k).split('\n')
      const changed = out.map((l, i) => (l !== lines[i] ? i + 1 : null)).filter(Boolean)
      assert.deepEqual(changed, [n])
    }
  })
})
