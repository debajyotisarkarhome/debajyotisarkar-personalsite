import { useState, useEffect, useCallback } from 'react'
import { api } from './api.js'

// Tracks the single-user session. Checks /api/auth/me once on mount so a
// valid cookie restores the session across reloads.
export function useAuth() {
  const [authed, setAuthed] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    api
      .me()
      .then(() => alive && setAuthed(true))
      .catch(() => alive && setAuthed(false))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [])

  const login = useCallback(async (password) => {
    await api.login(password)
    setAuthed(true)
  }, [])

  const logout = useCallback(async () => {
    await api.logout()
    setAuthed(false)
  }, [])

  return { authed, loading, login, logout }
}
