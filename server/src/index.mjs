import { buildApp } from './app.mjs'

const dbPath = process.env.DB_PATH || './notes.db'
const port = Number(process.env.PORT || 3001)

const app = buildApp({ dbPath })

app
  .listen({ host: '127.0.0.1', port })
  .then((addr) => {
    app.log?.info?.(`dsnotes api on ${addr}`)
    console.log(`dsnotes api listening on ${addr} (db: ${dbPath})`)
  })
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
