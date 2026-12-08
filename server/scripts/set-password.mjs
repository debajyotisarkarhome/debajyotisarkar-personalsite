// One-time (or anytime) password setter for the notes app. Run on the server:
//   DB_PATH=/var/lib/dsnotes/notes.db npm run set-password
// Reads the password from a hidden prompt and stores only its Argon2id hash.
// The plaintext is never written anywhere.
import readline from 'node:readline'
import { openDb } from '../src/db.mjs'
import { setPassword } from '../src/auth.mjs'

function askHidden(prompt) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    process.stdout.write(prompt)
    rl._writeToOutput = () => {} // suppress echo of typed characters
    rl.question('', (answer) => {
      rl.close()
      process.stdout.write('\n')
      resolve(answer)
    })
  })
}

async function main() {
  const dbPath = process.env.DB_PATH || './notes.db'
  const pw = await askHidden('New notes password: ')
  if (!pw || pw.length < 8) {
    console.error('Password must be at least 8 characters. Nothing changed.')
    process.exit(1)
  }
  const again = await askHidden('Confirm password: ')
  if (pw !== again) {
    console.error('Passwords did not match. Nothing changed.')
    process.exit(1)
  }
  const db = openDb(dbPath)
  await setPassword(db, pw)
  db.close()
  console.log(`Password set (db: ${dbPath}).`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
