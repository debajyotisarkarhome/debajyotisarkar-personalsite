import Fastify from 'fastify'
import { openDb } from './db.mjs'
import { authPlugin } from './auth.mjs'
import { notesRoutes } from './notes.mjs'

// Builds the full API. `dbPath` defaults to an in-memory DB (for tests).
export function buildApp({ dbPath } = {}) {
  const db = openDb(dbPath || ':memory:')
  const app = Fastify({ logger: false })

  app.get('/api/health', async () => ({ ok: true }))

  app.register(authPlugin, { db })
  app.register(notesRoutes, { db })

  app.addHook('onClose', (_instance, done) => {
    db.close()
    done()
  })

  return app
}
