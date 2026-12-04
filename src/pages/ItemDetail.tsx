import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { db, deleteItem, formatAttrValue, type AttrValue, type AttributeDef } from '../lib/db'
import { isSplit, itemTotalValue, perUnitColumns, unitLabel } from '../lib/units'
import { formatDate, formatPrice } from '../lib/format'
import { PhotoImg } from '../components/Thumb'

export default function ItemDetail() {
  const { id } = useParams()
  const nav = useNavigate()
  const item = useLiveQuery(() => db.items.get(id!), [id], null)
  const category = useLiveQuery(
    () => (item?.categoryId ? db.categories.get(item.categoryId) : undefined),
    [item?.categoryId],
  )
  const photos = useLiveQuery(() => db.photos.where('itemId').equals(id!).sortBy('createdAt'), [id])

  if (item === null) return null
  if (!item)
    return (
      <div className="page empty">
        <h2>Item not found</h2>
        <Link to="/">Back to items</Link>
      </div>
    )

  const split = isSplit(item)
  const columns = perUnitColumns(item, category)
  const total = itemTotalValue(item)
  const showCell = (key: string, def: AttributeDef | undefined, v: AttrValue | undefined) =>
    key === 'price' ? formatPrice(v as number | undefined) : key === 'purchaseDate' ? formatDate(v as string | undefined) : formatAttrValue(def, v)
  const fields: [string, string | undefined][] = [
    ['Category', category?.name],
    ['Location', item.location],
    ['Condition', item.condition],
    ['Quantity', item.quantity !== 1 ? String(item.quantity) : undefined],
    ['Price', formatPrice(item.price)],
    ['Total value', item.quantity > 1 && total !== undefined ? formatPrice(total) : undefined],
    ['Purchase date', formatDate(item.purchaseDate)],
    ['Serial number', item.serialNumber],
    ['UPC', item.upc],
  ]
  const catFields: [string, string][] = (category?.attributes ?? []).map((d) => [
    d.name,
    formatAttrValue(d, item.attributes[d.id]),
  ])

  const onDelete = async () => {
    if (!confirm(`Delete "${item.name}"? This can't be undone.`)) return
    await deleteItem(item.id)
    nav('/', { replace: true })
  }

  return (
    <div className="page detail">
      {photos && photos.length > 0 && (
        <div className="gallery">
          {photos.map((p) => (
            <PhotoImg key={p.id} blob={p.blob} alt={item.name} />
          ))}
        </div>
      )}
      <h1>{item.name}</h1>
      <dl className="fields">
        {[...fields, ...catFields, ...item.customAttributes.map((c) => [c.name, c.value] as [string, string])]
          .filter(([, v]) => v)
          .map(([k, v], i) => (
            <div key={i}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
      {split && (
        <section>
          <h2>Units</h2>
          <div className="units-scroll">
            <table className="units-table">
              <thead>
                <tr>
                  <th>Unit</th>
                  {columns.map((c) => (
                    <th key={c.key}>{c.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {item.units!.map((u, i) => (
                  <tr key={u.id}>
                    <td>{unitLabel(u, i)}</td>
                    {columns.map((c) => (
                      <td key={c.key} className={c.key === 'notes' ? 'notes' : undefined}>
                        {showCell(c.key, c.def, u.values[c.key]) || <span className="muted">—</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {item.notes && (
        <section>
          <h2>Notes</h2>
          <p className="notes">{item.notes}</p>
        </section>
      )}
      <p className="muted small">
        Added {new Date(item.createdAt).toLocaleDateString()} · Updated {new Date(item.updatedAt).toLocaleString()}
      </p>
      <div className="actions">
        <Link className="button primary" to={`/items/${item.id}/edit`}>
          Edit
        </Link>
        <Link className="button" to={`/items/new?copy=${item.id}`}>
          Duplicate
        </Link>
        <button className="danger" onClick={onDelete}>
          Delete
        </button>
      </div>
    </div>
  )
}
