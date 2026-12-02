import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useNavigate } from 'react-router-dom'
import { db } from '../lib/db'

export default function Categories() {
  const nav = useNavigate()
  const categories = useLiveQuery(() => db.categories.orderBy('name').toArray(), [])
  const counts = useLiveQuery(async () => {
    const m = new Map<string, number>()
    await db.items.each((i) => i.categoryId && m.set(i.categoryId, (m.get(i.categoryId) ?? 0) + 1))
    return m
  }, [])
  if (!categories) return null
  return (
    <div className="page">
      <h1>Categories</h1>
      <p className="muted">Categories define extra attributes for their items, like “Screen size” for TVs or “Author” for books.</p>
      {categories.length === 0 ? (
        <div className="empty">
          <p>No categories yet.</p>
        </div>
      ) : (
        <ul className="list">
          {categories.map((c) => (
            <li key={c.id}>
              <Link to={`/categories/${c.id}`} className="row">
                <div className="row-main">
                  <strong>{c.name}</strong>
                  <span className="muted small">
                    {c.attributes.length ? c.attributes.map((a) => a.name).join(', ') : 'No attributes'}
                  </span>
                </div>
                <button
                  type="button"
                  className="pill"
                  aria-label={`Show ${counts?.get(c.id) ?? 0} items`}
                  onClick={(e) => {
                    e.preventDefault()
                    nav(`/?cat=${c.id}`)
                  }}
                >
                  {counts?.get(c.id) ?? 0}
                </button>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link to="/categories/new" className="fab" aria-label="Add category">
        +
      </Link>
    </div>
  )
}
