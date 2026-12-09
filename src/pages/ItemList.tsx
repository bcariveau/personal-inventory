import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { db, type Item } from '../lib/db'
import { formatPrice } from '../lib/format'
import { isSplit, itemLocations, itemTotalValue, unitSearchText } from '../lib/units'
import { Thumb } from '../components/Thumb'

type Sort = 'updated' | 'name' | 'price' | 'location'

/** Unit prices: one for most items, several when price is tracked per unit. */
function prices(item: Item): number[] {
  if (isSplit(item) && item.perUnit!.includes('price')) return item.units!.map((u) => u.values.price).filter((p): p is number => typeof p === 'number')
  return item.price === undefined ? [] : [item.price]
}

function priceText(item: Item) {
  const p = prices(item)
  if (!p.length) return undefined
  const [lo, hi] = [Math.min(...p), Math.max(...p)]
  return lo === hi ? formatPrice(lo) : `${formatPrice(lo)}–${formatPrice(hi)}`
}

function locationText(item: Item) {
  const l = itemLocations(item)
  return l.length > 2 ? `${l[0]} +${l.length - 1} more` : l.join(', ')
}

function matches(item: Item, q: string, attrText: string) {
  const hay = [item.name, item.serialNumber, item.upc, item.location, item.notes, item.condition, attrText, unitSearchText(item)]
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
  // Photo tags per item, so searching "receipt" finds items with a photo tagged that way.
  const photoTags = useLiveQuery(async () => {
    const byItem = new Map<string, string>()
    for (const p of await db.photos.toArray()) if (p.tags?.length) byItem.set(p.itemId, `${byItem.get(p.itemId) ?? ''} ${p.tags.join(' ')}`)
    return byItem
  }, [])

  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params)
    if (v) next.set(k, v)
    else next.delete(k)
    setParams(next, { replace: true })
  }

  const locations = useMemo(
    () => [...new Set((items ?? []).flatMap(itemLocations))].sort(),
    [items],
  )

  const filtered = useMemo(() => {
    if (!items) return []
    const needle = q.trim().toLowerCase()
    const out = items.filter((it) => {
      if (cat === '_none' ? it.categoryId : cat && it.categoryId !== cat) return false
      if (loc && !itemLocations(it).includes(loc)) return false
      if (!needle) return true
      const attrText = [...Object.values(it.attributes), ...it.customAttributes.flatMap((c) => [c.name, c.value]), photoTags?.get(it.id) ?? ''].join(' ')
      return matches(it, needle, attrText)
    })
    const cmp: Record<Sort, (a: Item, b: Item) => number> = {
      updated: (a, b) => b.updatedAt - a.updatedAt,
      name: (a, b) => a.name.localeCompare(b.name),
      price: (a, b) => Math.max(-1, ...prices(b)) - Math.max(-1, ...prices(a)),
      location: (a, b) => (itemLocations(a)[0] ?? '￿').localeCompare(itemLocations(b)[0] ?? '￿'),
    }
    return out.sort(cmp[sort])
  }, [items, q, cat, loc, sort, photoTags])

  const total = filtered.reduce((s, i) => s + (itemTotalValue(i) ?? 0), 0)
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
            <option value="">Category</option>
            {categories?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value="_none">Uncategorized</option>
          </select>
          <select value={loc} onChange={(e) => set('loc', e.target.value)} aria-label="Location">
            <option value="">Location</option>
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
                  <Thumb itemId={it.id} name={it.name} featured={it.featuredPhotoId} />
                  <div className="row-main">
                    <strong>
                      {it.name}
                      {it.quantity > 1 && <span className="muted"> ×{it.quantity}</span>}
                    </strong>
                    <span className="muted small">
                      {[it.categoryId && catName.get(it.categoryId), locationText(it)].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                  {priceText(it) && <span className="price">{priceText(it)}</span>}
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
