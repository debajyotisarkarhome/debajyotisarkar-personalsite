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
