import { HashRouter, Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import ItemList from './pages/ItemList'
import ItemDetail from './pages/ItemDetail'
import ItemForm from './pages/ItemForm'
import Categories from './pages/Categories'
import CategoryForm from './pages/CategoryForm'
import Settings from './pages/Settings'
import Sync from './pages/Sync'
import Join from './pages/Join'
import { useSyncStatus } from './components/syncHooks'
import { useOnline } from './components/hooks'
import { UpdatePrompt } from './components/UpdatePrompt'

function Header() {
  const loc = useLocation()
  const nav = useNavigate()
  const isRoot = ['/', '/categories', '/settings'].includes(loc.pathname)
  const online = useOnline()
  const sync = useSyncStatus()
  return (
    <header className="topbar">
      {!isRoot && (
        <button className="icon-btn back" onClick={() => nav(-1)} aria-label="Back">
          ‹
        </button>
      )}
      <span className="brand">
        <img src="./favicon.svg" alt="" width="28" height="28" />
        <span className="wordmark">
          HOME<span>VAULT</span>
        </span>
      </span>
      <span className="topbar-end">
        {!online && <span className="badge">Offline</span>}
        {sync.state !== 'off' && (
          <Link
            to="/sync"
            className={`sync-icon ${sync.state}`}
            aria-label={
              { syncing: 'Syncing', idle: 'Synced', error: 'Sync problem', offline: 'Sync paused while offline', off: '' }[sync.state] +
              (sync.pending ? `, ${sync.pending} waiting` : '')
            }
            title="Sync & sharing"
          >
            {sync.state === 'error' ? '!' : '⟳'}
          </Link>
        )}
      </span>
    </header>
  )
}

export default function App() {
  return (
    <HashRouter>
      <Header />
      <main>
        <Routes>
          <Route path="/" element={<ItemList />} />
          <Route path="/items/new" element={<ItemForm />} />
          <Route path="/items/:id" element={<ItemDetail />} />
          <Route path="/items/:id/edit" element={<ItemForm />} />
          <Route path="/categories" element={<Categories />} />
          <Route path="/categories/new" element={<CategoryForm />} />
          <Route path="/categories/:id" element={<CategoryForm />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/sync" element={<Sync />} />
          <Route path="/join" element={<Join />} />
          <Route path="*" element={<ItemList />} />
        </Routes>
      </main>
      <nav className="tabbar">
        <NavLink to="/" end>
          <span aria-hidden>▤</span>Items
        </NavLink>
        <NavLink to="/categories">
          <span aria-hidden>◫</span>Categories
        </NavLink>
        <NavLink to="/settings">
          <span aria-hidden>⚙</span>Settings
        </NavLink>
      </nav>
      <UpdatePrompt />
    </HashRouter>
  )
}
