import { useAuth } from '../notes/useAuth.js'
import LoginForm from '../notes/LoginForm.jsx'
import '../notes/notes.css'

// Login gate for the notes app. The authed branch is a stub here; the full
// notebook UI replaces it in the next task.
export default function NotesRoute() {
  const { authed, loading, login, logout } = useAuth()

  if (loading) return <div className="notes-gate">Loading…</div>
  if (!authed) return <LoginForm onLogin={login} />

  return (
    <div className="notes-gate">
      <p>Signed in. The notebook UI arrives in the next task.</p>
      <button className="notes-login-btn" onClick={logout}>
        Log out
      </button>
    </div>
  )
}
