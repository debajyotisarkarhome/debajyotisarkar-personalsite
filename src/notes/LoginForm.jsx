import { useState } from 'react'

// The gate. One password field; a 401 is the expected, named failure.
export default function LoginForm({ onLogin }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onLogin(password)
    } catch (err) {
      setError(err.status === 401 ? 'Wrong password.' : 'Something went wrong — try again.')
      setBusy(false)
    }
  }

  return (
    <div className="notes-gate">
      <form className="notes-login" onSubmit={submit}>
        <h1 className="notes-login-title">Notes</h1>
        <p className="notes-login-sub">A private notebook. Enter the password to continue.</p>
        <input
          className="notes-login-input"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          aria-label="Password"
          autoFocus
        />
        {error && (
          <div className="notes-login-error" role="alert">
            {error}
          </div>
        )}
        <button className="notes-login-btn" type="submit" disabled={busy || !password}>
          {busy ? 'Checking…' : 'Unlock'}
        </button>
      </form>
    </div>
  )
}
