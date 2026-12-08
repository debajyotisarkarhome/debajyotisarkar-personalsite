import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { openDb } from '../src/db.mjs'
import { authPlugin, setPassword } from '../src/auth.mjs'
import { notesRoutes } from '../src/notes.mjs'

export async function buildVaultApp() {
  const db = openDb(':memory:')
  await setPassword(db, 'pw')
  const dataDir = mkdtempSync(join(tmpdir(), 'vault-t-'))
  const app = Fastify()
  await app.register(multipart, { throwFileSizeLimit: false, limits: { fileSize: 256 * 1024 * 1024, files: 1 } })
  await app.register(authPlugin, { db })
  await app.register(notesRoutes, { db, dataDir })
  await app.ready()
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'pw' } })
  const cookie = String(login.headers['set-cookie']).split(';')[0]
  const call = (method, url, payload) => app.inject({ method, url, headers: { cookie }, payload })
  return { app, db, dataDir, attachDir: join(dataDir, 'attachments'), call }
}
