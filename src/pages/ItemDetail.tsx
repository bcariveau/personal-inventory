import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { ReactNode } from 'react'
import { db, deleteItem, formatAttrValue, type AttrValue, type AttributeDef } from '../lib/db'
import { PHOTOS_KEY, customDef, isSplit, itemTotalValue, perUnitColumns, unitLabel } from '../lib/units'
import { formatDate, formatPrice } from '../lib/format'
import { PhotoImg } from '../components/Thumb'
import { PhotoCarousel } from '../components/PhotoCarousel'
import { PhotoViewer } from '../components/PhotoViewer'
import { pickFeatured } from '../lib/photos'

export default function ItemDetail() {
  const { id } = useParams()
  const nav = useNavigate()
  const item = useLiveQuery(() => db.items.get(id!), [id], null)
  const category = useLiveQuery(() => (item?.categoryId ? db.categories.get(item.categoryId) : undefined), [item?.categoryId])
  const photos = useLiveQuery(() => db.photos.where('itemId').equals(id!).sortBy('createdAt'), [id])
  // The full-screen viewer lives in the address (?photo=…), so the phone's Back button closes it.
  const loc = useLocation()
  const [params] = useSearchParams()
  const viewing = params.get('photo') ?? undefined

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
  const unitPhotos = (unitId: string) => (photos ?? []).filter((p) => !p.attr && p.unitId === unitId)
  const validUnits = new Set(split && item.perUnit!.includes(PHOTOS_KEY) ? item.units!.map((u) => u.id) : [])
  // The featured photo comes first (even a unit's photo), then the other shared photos.
  const featured = pickFeatured(photos ?? [], item.featuredPhotoId)
  const shared = (photos ?? []).filter((p) => !p.attr && !(p.unitId && validUnits.has(p.unitId)) && p.id !== featured?.id)
  const gallery = featured ? [featured, ...shared] : shared
  const openPhoto = (photoId: string) => nav({ search: `?photo=${photoId}` }, { state: { viewer: true } })
  const closePhoto = () => ((loc.state as { viewer?: boolean } | null)?.viewer ? nav(-1) : nav({ search: '' }, { replace: true }))
  // Which photos the viewer pages through: the gallery, a unit's photos, or just the one photo tapped.
  const viewed = viewing ? photos?.find((p) => p.id === viewing) : undefined
  const viewerList = !viewed
    ? []
    : gallery.some((p) => p.id === viewed.id)
      ? gallery
      : !viewed.attr && viewed.unitId && validUnits.has(viewed.unitId)
        ? unitPhotos(viewed.unitId)
        : [viewed]
  const photoButton = (photoId: string, children: ReactNode, label: string) => (
    <button type="button" className="photo-btn" onClick={() => openPhoto(photoId)} aria-label={`${label}. Open full screen`}>
      {children}
    </button>
  )
  /** A detail's value for display: photos as images, money and dates formatted. */
  const show = (key: string, def: AttributeDef | undefined, v: AttrValue | undefined, unitId?: string): ReactNode => {
    if (key === PHOTOS_KEY && unitId) {
      const list = unitPhotos(unitId)
      return list.length ? (
        <span className="cell-photos">
          {list.map((p, i) => (
            <span key={p.id}>{photoButton(p.id, <PhotoImg blob={p.blob} alt="" className="cell-photo" />, `Photo ${i + 1}`)}</span>
          ))}
        </span>
      ) : (
        ''
      )
    }
    if (v === undefined || v === '') return ''
    if (def?.type === 'photo') {
      const p = photos?.find((x) => x.id === String(v))
      return p ? photoButton(p.id, <PhotoImg blob={p.blob} alt={def.name} className={unitId ? 'cell-photo' : 'attr-photo'} />, def.name) : ''
    }
    if (key === 'price') return formatPrice(v as number)
    if (key === 'purchaseDate' || def?.type === 'date') return formatDate(String(v))
    return formatAttrValue(def, v)
  }
  const fields: [string, ReactNode][] = [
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
  const catFields: [string, ReactNode][] = (category?.attributes ?? []).map((d) => [d.name, show(`a:${d.id}`, d, item.attributes[d.id])])
  const customFields: [string, ReactNode][] = item.customAttributes.map((c) => [
    c.name,
    show(`c:${c.name}`, customDef({ name: c.name, type: c.type ?? 'text' }), c.value),
  ])

  const onDelete = async () => {
    if (!confirm(`Delete "${item.name}"? This can't be undone.`)) return
    await deleteItem(item.id)
    nav('/', { replace: true })
  }

  return (
    <div className="page detail">
      {gallery.length > 0 && <PhotoCarousel photos={gallery} alt={item.name} activeId={viewing} onOpen={openPhoto} />}
      <h1>{item.name}</h1>
      <dl className="fields">
        {[...fields, ...catFields, ...customFields]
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
                        {show(c.key, c.def, u.values[c.key], u.id) || <span className="muted">—</span>}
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
      {viewed && (
        <PhotoViewer
          photos={viewerList}
          index={Math.max(
            0,
            viewerList.findIndex((p) => p.id === viewed.id),
          )}
          alt={item.name}
          onIndex={(i) => nav({ search: `?photo=${viewerList[i].id}` }, { replace: true, state: loc.state })}
          onClose={closePhoto}
        />
      )}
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
