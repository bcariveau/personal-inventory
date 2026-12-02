import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { db, type Item } from '../lib/db'
import { formatPrice } from '../lib/format'
import { Thumb } from '../components/Thumb'

type Sort = 'updated' | 'name' | 'price' | 'location'

function matches(item: Item, q: string, attrText: string) {
  const hay = [item.name, item.serialNumber, item.upc, item.location, item.notes, item.condition, attrText]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return q.split(/\s+/).every((t) => hay.includes(t))
}

export default function ItemList() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const cat = params.get('cat') ?? ''
  const loc = params.get('loc') ?? ''
  const [sort, setSort] = useState<Sort>('updated')
  const items = useLiveQuery(() => db.items.toArray(), [])
  const categories = useLiveQuery(() => db.categories.orderBy('name').toArray(), [])

  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params)
    if (v) next.set(k, v)
    else next.delete(k)
    setParams(next, { replace: true })
  }

  const locations = useMemo(
    () => [...new Set((items ?? []).map((i) => i.location).filter((l): l is string => !!l))].sort(),
    [items],
  )

  const filtered = useMemo(() => {
    if (!items) return []
    const needle = q.trim().toLowerCase()
    const out = items.filter((it) => {
      if (cat === '_none' ? it.categoryId : cat && it.categoryId !== cat) return false
      if (loc && it.location !== loc) return false
      if (!needle) return true
      const attrText = [...Object.values(it.attributes), ...it.customAttributes.flatMap((c) => [c.name, c.value])].join(' ')
      return matches(it, needle, attrText)
    })
    const cmp: Record<Sort, (a: Item, b: Item) => number> = {
      updated: (a, b) => b.updatedAt - a.updatedAt,
      name: (a, b) => a.name.localeCompare(b.name),
      price: (a, b) => (b.price ?? -1) - (a.price ?? -1),
      location: (a, b) => (a.location ?? '￿').localeCompare(b.location ?? '￿'),
    }
    return out.sort(cmp[sort])
  }, [items, q, cat, loc, sort])

  const total = filtered.reduce((s, i) => s + (i.price ?? 0) * (i.quantity || 1), 0)
  const catName = new Map((categories ?? []).map((c) => [c.id, c.name]))

  if (!items) return null

  return (
    <div className="page">
      <div className="toolbar">
        <input
          type="search"
          placeholder="Search name, serial, UPC, notes…"
          value={q}
          onChange={(e) => set('q', e.target.value)}
          aria-label="Search"
        />
        <div className="filters">
          <select value={cat} onChange={(e) => set('cat', e.target.value)} aria-label="Category">
            <option value="">All categories</option>
            {categories?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value="_none">Uncategorized</option>
          </select>
          <select value={loc} onChange={(e) => set('loc', e.target.value)} aria-label="Location">
            <option value="">All locations</option>
            {locations.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
            <option value="updated">Recent</option>
            <option value="name">Name</option>
            <option value="price">Price</option>
            <option value="location">Location</option>
          </select>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="empty">
          <h2>No items yet</h2>
          <p>Add your first item to start your inventory. Everything is stored on this device and works offline.</p>
          <Link className="button primary" to="/items/new">
            Add item
          </Link>
        </div>
      ) : (
        <>
          <p className="summary muted">
            {filtered.length} {filtered.length === 1 ? 'item' : 'items'}
            {total > 0 && <> · {formatPrice(total)}</>}
          </p>
          <ul className="list">
            {filtered.map((it) => (
              <li key={it.id}>
                <Link to={`/items/${it.id}`} className="row">
                  <Thumb itemId={it.id} name={it.name} />
                  <div className="row-main">
                    <strong>
                      {it.name}
                      {it.quantity > 1 && <span className="muted"> ×{it.quantity}</span>}
                    </strong>
                    <span className="muted small">
                      {[it.categoryId && catName.get(it.categoryId), it.location].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                  {it.price !== undefined && <span className="price">{formatPrice(it.price)}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <Link to="/items/new" className="fab" aria-label="Add item">
        +
      </Link>
    </div>
  )
}
