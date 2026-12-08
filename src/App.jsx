import { BrowserRouter, Routes, Route } from 'react-router-dom'
import Site from './routes/Site.jsx'
import NotesRoute from './routes/NotesRoute.jsx'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Site />} />
        <Route path="/notes/*" element={<NotesRoute />} />
      </Routes>
    </BrowserRouter>
  )
}
