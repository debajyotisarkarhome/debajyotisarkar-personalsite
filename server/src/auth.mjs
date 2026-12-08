import fp from 'fastify-plugin'
import cookie from '@fastify/cookie'
import jwt from '@fastify/jwt'
import rateLimit from '@fastify/rate-limit'
import { hash, verify } from '@node-rs/argon2'
import { randomBytes } from 'node:crypto'

const COOKIE = 'token'

const cookieOpts = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' }

function ensureJwtSecret(db) {
  const row = db.prepare('SELECT value FROM config WHERE key = ?').get('jwt_secret')
  if (row) return row.value
  const secret = randomBytes(48).toString('hex')
  db.prepare('INSERT INTO config (key, value) VALUES (?, ?)').run('jwt_secret', secret)
  return secret
}

// Writes the owner's password hash (Argon2id) and ensures a JWT secret exists.
// The only stored form of the password is the hash.
export async function setPassword(db, plaintext) {
  ensureJwtSecret(db)
  const h = await hash(plaintext)
  db.prepare(
    'INSERT INTO config (key, value) VALUES (?, ?) ' +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run('password_hash', h)
}

async function authPluginImpl(fastify, opts) {
  const db = opts.db
  const secret = ensureJwtSecret(db)

  await fastify.register(cookie)
  await fastify.register(jwt, {
    secret,
    cookie: { cookieName: COOKIE, signed: false },
  })
  await fastify.register(rateLimit, { global: false })

  // preHandler that 401s unless a valid session cookie is present.
  fastify.decorate('requireAuth', async function requireAuth(req, reply) {
    try {
      await req.jwtVerify()
    } catch {
      return reply.code(401).send({ error: 'unauthorized' })
    }
  })

  fastify.post(
    '/api/auth/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const password = req.body?.password
      const row = db.prepare('SELECT value FROM config WHERE key = ?').get('password_hash')
      if (!row || typeof password !== 'string') {
        return reply.code(401).send({ error: 'invalid credentials' })
      }
      let ok = false
      try {
        ok = await verify(row.value, password)
      } catch {
        ok = false
      }
      if (!ok) return reply.code(401).send({ error: 'invalid credentials' })
      const token = await reply.jwtSign({ sub: 'owner' }, { expiresIn: '7d' })
      reply.setCookie(COOKIE, token, { ...cookieOpts, maxAge: 7 * 24 * 3600 })
      return { ok: true }
    },
  )

  fastify.post('/api/auth/logout', async (req, reply) => {
    reply.clearCookie(COOKIE, { ...cookieOpts })
    return { ok: true }
  })

  fastify.get('/api/auth/me', { preHandler: [fastify.requireAuth] }, async () => {
    return { authed: true }
  })
}

export const authPlugin = fp(authPluginImpl, { name: 'auth' })
