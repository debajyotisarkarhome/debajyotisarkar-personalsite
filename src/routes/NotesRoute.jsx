import { useAuth } from '../notes/useAuth.js'
import LoginForm from '../notes/LoginForm.jsx'
import NotesApp from '../notes/NotesApp.jsx'
import '../notes/notes.css'

// Login gate for the notes app.
export default function NotesRoute() {
  const { authed, loading, login, logout } = useAuth()

  if (loading) return <div className="notes-gate">Loading…</div>
  if (!authed) return <LoginForm onLogin={login} />
  return <NotesApp onLogout={logout} />
}
