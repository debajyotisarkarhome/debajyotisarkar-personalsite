import { mkdtempSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { openDb } from './db.mjs'
import { authPlugin } from './auth.mjs'
import { notesRoutes } from './notes.mjs'

// Compressed-upload ceiling for /api/import. The zip-bomb guard enforces the
// uncompressed caps separately inside importVault.
const MAX_UPLOAD_BYTES = 256 * 1024 * 1024

// Builds the full API. `dbPath` defaults to an in-memory DB (for tests).
// `dataDir` is where the vault's files live (default: the DB's directory; a
// temp dir for the in-memory DB). Threaded to notesRoutes for later tasks.
export function buildApp({ dbPath, dataDir } = {}) {
  const resolvedDbPath = dbPath || ':memory:'
  const db = openDb(resolvedDbPath)
  const resolvedDataDir =
    dataDir ||
    (resolvedDbPath === ':memory:'
      ? mkdtempSync(join(tmpdir(), 'vault-'))
      : dirname(resolvedDbPath))

  const app = Fastify({ logger: false })

  app.get('/api/health', async () => ({ ok: true }))

  app.register(multipart, {
    throwFileSizeLimit: false,
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  })
  app.register(authPlugin, { db })
  app.register(notesRoutes, { db, dataDir: resolvedDataDir })

  app.addHook('onClose', (_instance, done) => {
    db.close()
    done()
  })

  return app
}
