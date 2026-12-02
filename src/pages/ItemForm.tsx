import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  CONDITIONS,
  db,
  newId,
  remapAttributes,
  type AttrValue,
  type Condition,
  type CustomAttribute,
  type Item,
  type Photo,
} from '../lib/db'
import { resizeImage } from '../lib/photos'
import { AttributeInput } from '../components/AttributeInput'
import { BarcodeScanner, canScanBarcodes } from '../components/BarcodeScanner'
import { PhotoImg } from '../components/Thumb'
import { OcrPanel, type OcrTarget } from '../components/OcrPanel'
import { CameraCapture, useCameraMode } from '../components/CameraCapture'

interface Draft {
  name: string
  categoryId: string
  serialNumber: string
  upc: string
  price: string
  purchaseDate: string
  location: string
  condition: string
  quantity: string
  notes: string
  attributes: Record<string, AttrValue>
  customAttributes: CustomAttribute[]
}

const emptyDraft: Draft = {
  name: '',
  categoryId: '',
  serialNumber: '',
  upc: '',
  price: '',
  purchaseDate: '',
  location: '',
  condition: '',
  quantity: '1',
  notes: '',
  attributes: {},
  customAttributes: [],
}

function toDraft(it: Item): Draft {
  return {
    name: it.name,
    categoryId: it.categoryId ?? '',
    serialNumber: it.serialNumber ?? '',
    upc: it.upc ?? '',
    price: it.price === undefined ? '' : String(it.price),
    purchaseDate: it.purchaseDate ?? '',
    location: it.location ?? '',
    condition: it.condition ?? '',
    quantity: String(it.quantity ?? 1),
    notes: it.notes ?? '',
    attributes: { ...it.attributes },
    customAttributes: it.customAttributes.map((c) => ({ ...c })),
  }
}

const opt = (s: string) => s.trim() || undefined

export default function ItemForm() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const copyFrom = params.get('copy')
  const nav = useNavigate()
  const categories = useLiveQuery(() => db.categories.orderBy('name').toArray(), [])
  const locations = useLiveQuery(async () => {
    const all = await db.items.orderBy('location').uniqueKeys()
    return all.filter((l): l is string => typeof l === 'string' && l !== '')
  }, [])

  const [draft, setDraft] = useState<Draft>()
  const [original, setOriginal] = useState<Item>()
  const [photos, setPhotos] = useState<Photo[]>([])
  const [removedPhotos, setRemovedPhotos] = useState<string[]>([])
  const [scanTarget, setScanTarget] = useState<'upc' | 'serialNumber'>()
  const [saving, setSaving] = useState(false)
  const [ocrImage, setOcrImage] = useState<Blob>()
  const [camera, setCamera] = useState<'photo' | 'label'>()
  const cameraMode = useCameraMode()

  useEffect(() => {
    ;(async () => {
      if (id) {
        const it = await db.items.get(id)
        if (!it) return nav('/', { replace: true })
        setOriginal(it)
        setDraft(toDraft(it))
        setPhotos(await db.photos.where('itemId').equals(id).sortBy('createdAt'))
      } else if (copyFrom) {
        const it = await db.items.get(copyFrom)
        setDraft(it ? { ...toDraft(it), name: `${it.name} (copy)`, serialNumber: '' } : emptyDraft)
      } else {
        setDraft({ ...emptyDraft, categoryId: params.get('cat') ?? '' })
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, copyFrom])

  const update = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => d && { ...d, [k]: v })

  const onScan = useCallback(
    (v: string) => {
      if (scanTarget) setDraft((d) => d && { ...d, [scanTarget]: v })
      setScanTarget(undefined)
    },
    [scanTarget],
  )

  if (!draft || !categories) return null
  const category = categories.find((c) => c.id === draft.categoryId)

  const changeCategory = (newCatId: string) => {
    const from = categories.find((c) => c.id === draft.categoryId)
    const to = categories.find((c) => c.id === newCatId)
    const moved = remapAttributes(draft, from, to)
    setDraft({ ...draft, ...moved, categoryId: newCatId })
  }

  const addPhotos = async (files: Iterable<Blob> | ArrayLike<Blob> | null): Promise<Photo[]> => {
    if (!files) return []
    const added: Photo[] = []
    for (const f of Array.from(files)) {
      added.push({ id: newId(), itemId: id ?? '', blob: await resizeImage(f), createdAt: Date.now() + added.length })
    }
    setPhotos((p) => [...p, ...added])
    return added
  }

  const textAttrs = (category?.attributes ?? []).filter((d) => ['text', 'number', 'url'].includes(d.type))
  const ocrTargets: OcrTarget[] = [
    { key: 'name', label: 'Name' },
    { key: 'serialNumber', label: 'Serial number' },
    { key: 'upc', label: 'UPC' },
    { key: 'price', label: 'Price' },
    { key: 'location', label: 'Location' },
    ...textAttrs.map((d) => ({ key: `attr:${d.id}`, label: d.name })),
    { key: 'custom', label: '+ Custom attribute…' },
    { key: 'notes', label: 'Add to notes' },
  ]

  const applyOcr = (key: string, value: string) => {
    setDraft((d) => {
      if (!d) return d
      const setAttrOrCustom = (name: string) => {
        const def = category?.attributes.find((a) => a.name.trim().toLowerCase() === name.toLowerCase())
        if (def) return { ...d, attributes: { ...d.attributes, [def.id]: value } }
        return { ...d, customAttributes: [...d.customAttributes, { name, value }] }
      }
      if (key === 'price') {
        const n = parseFloat(value.replace(/[^\d.,]/g, '').replace(',', '.'))
        return Number.isNaN(n) ? d : { ...d, price: String(n) }
      }
      if (key === 'notes') return { ...d, notes: d.notes ? `${d.notes}\n${value}` : value }
      if (key === 'model') return setAttrOrCustom('Model')
      if (key === 'custom') {
        const name = prompt('Attribute name', '')?.trim()
        return name ? setAttrOrCustom(name) : d
      }
      if (key.startsWith('attr:')) {
        const def = category?.attributes.find((a) => a.id === key.slice(5))
        const v = def?.type === 'number' ? Number(value.replace(/[^\d.-]/g, '')) : value
        return { ...d, attributes: { ...d.attributes, [key.slice(5)]: v } }
      }
      return { ...d, [key]: value }
    })
  }

  const removePhoto = (pid: string) => {
    setPhotos((p) => p.filter((x) => x.id !== pid))
    setRemovedPhotos((r) => [...r, pid])
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft.name.trim()) return
    setSaving(true)
    const now = Date.now()
    const attrs: Record<string, AttrValue> = {}
    for (const def of category?.attributes ?? []) {
      const v = draft.attributes[def.id]
      if (v !== undefined && v !== '') attrs[def.id] = v
    }
    const price = draft.price.trim() === '' ? undefined : Number(draft.price)
    const item: Item = {
      id: original?.id ?? newId(),
      name: draft.name.trim(),
      categoryId: opt(draft.categoryId),
      serialNumber: opt(draft.serialNumber),
      upc: opt(draft.upc),
      price: price !== undefined && !Number.isNaN(price) ? price : undefined,
      purchaseDate: opt(draft.purchaseDate),
      location: opt(draft.location),
      condition: (opt(draft.condition) as Condition | undefined) ?? undefined,
      quantity: Math.max(0, Math.round(Number(draft.quantity) || 1)),
      notes: opt(draft.notes),
      attributes: attrs,
      customAttributes: draft.customAttributes
        .map((c) => ({ name: c.name.trim(), value: c.value.trim() }))
        .filter((c) => c.name),
      createdAt: original?.createdAt ?? now,
      updatedAt: now,
    }
    await db.transaction('rw', db.items, db.photos, async () => {
      await db.items.put(item)
      if (removedPhotos.length) await db.photos.bulkDelete(removedPhotos)
      await db.photos.bulkPut(photos.map((p) => ({ ...p, itemId: item.id })))
    })
    nav(`/items/${item.id}`, { replace: true })
  }

  const scanButton = (target: 'upc' | 'serialNumber') =>
    canScanBarcodes() && (
      <button type="button" className="icon-btn" onClick={() => setScanTarget(target)} aria-label="Scan barcode">
        ▦
      </button>
    )

  return (
    <form className="page form" onSubmit={onSubmit}>
      <h1>{original ? 'Edit item' : 'New item'}</h1>

      <div className="field">
        <label htmlFor="name">Name *</label>
        <input id="name" required autoFocus={!original} value={draft.name} onChange={(e) => update('name', e.target.value)} />
      </div>

      <div className="grid2">
        <div className="field">
          <label htmlFor="category">Category</label>
          <select id="category" value={draft.categoryId} onChange={(e) => changeCategory(e.target.value)}>
            <option value="">None</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="location">Location</label>
          <input id="location" list="locations" value={draft.location} onChange={(e) => update('location', e.target.value)} />
          <datalist id="locations">{locations?.map((l) => <option key={l} value={l} />)}</datalist>
        </div>
        <div className="field">
          <label htmlFor="condition">Condition</label>
          <select id="condition" value={draft.condition} onChange={(e) => update('condition', e.target.value)}>
            <option value="">—</option>
            {CONDITIONS.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="quantity">Quantity</label>
          <input id="quantity" type="number" inputMode="numeric" min={0} value={draft.quantity} onChange={(e) => update('quantity', e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="price">Price</label>
          <input id="price" type="number" inputMode="decimal" step="0.01" min={0} value={draft.price} onChange={(e) => update('price', e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="purchaseDate">Purchase date</label>
          <input id="purchaseDate" type="date" value={draft.purchaseDate} onChange={(e) => update('purchaseDate', e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="serial">Serial number</label>
          <div className="input-row">
            <input id="serial" value={draft.serialNumber} onChange={(e) => update('serialNumber', e.target.value)} autoCapitalize="characters" />
            {scanButton('serialNumber')}
          </div>
        </div>
        <div className="field">
          <label htmlFor="upc">UPC / barcode</label>
          <div className="input-row">
            <input id="upc" inputMode="numeric" value={draft.upc} onChange={(e) => update('upc', e.target.value)} />
            {scanButton('upc')}
          </div>
        </div>
      </div>

      {category && category.attributes.length > 0 && (
        <fieldset>
          <legend>{category.name} details</legend>
          <div className="grid2">
            {category.attributes.map((def) => (
              <AttributeInput
                key={def.id}
                def={def}
                value={draft.attributes[def.id]}
                onChange={(v) => {
                  const next = { ...draft.attributes }
                  if (v === undefined) delete next[def.id]
                  else next[def.id] = v
                  update('attributes', next)
                }}
              />
            ))}
          </div>
        </fieldset>
      )}

      <fieldset>
        <legend>Custom attributes</legend>
        {draft.customAttributes.map((c, i) => (
          <div className="custom-row" key={i}>
            <input
              placeholder="Name"
              aria-label="Attribute name"
              value={c.name}
              onChange={(e) => update('customAttributes', draft.customAttributes.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
            />
            <input
              placeholder="Value"
              aria-label="Attribute value"
              value={c.value}
              onChange={(e) => update('customAttributes', draft.customAttributes.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
            />
            <button
              type="button"
              className="icon-btn"
              aria-label="Remove attribute"
              onClick={() => update('customAttributes', draft.customAttributes.filter((_, j) => j !== i))}
            >
              ✕
            </button>
          </div>
        ))}
        <button type="button" onClick={() => update('customAttributes', [...draft.customAttributes, { name: '', value: '' }])}>
          + Add attribute
        </button>
      </fieldset>

      <fieldset>
        <legend>Photos</legend>
        {photos.length > 0 && (
          <div className="photo-grid">
            {photos.map((p) => (
              <div key={p.id} className="photo-cell">
                <PhotoImg blob={p.blob} alt="" />
                <button type="button" className="icon-btn remove" aria-label="Remove photo" onClick={() => removePhoto(p.id)}>
                  ✕
                </button>
                <button type="button" className="icon-btn read" aria-label="Read text from photo" title="Read text" onClick={() => setOcrImage(p.blob)}>
                  Aa
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="actions wrap photo-actions">
          {cameraMode === 'native' && (
            <>
              <label className="button primary">
                📷 Take photo
                <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => addPhotos(e.target.files).then(() => (e.target.value = ''))} />
              </label>
              <label className="button">
                🔎 Scan a label
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  hidden
                  onChange={(e) =>
                    addPhotos(e.target.files).then((added) => {
                      e.target.value = ''
                      if (added[0]) setOcrImage(added[0].blob)
                    })
                  }
                />
              </label>
            </>
          )}
          {cameraMode === 'webcam' && (
            <>
              <button type="button" className="primary" onClick={() => setCamera('photo')}>
                📷 Take photo
              </button>
              <button type="button" onClick={() => setCamera('label')}>
                🔎 Scan a label
              </button>
            </>
          )}
          {cameraMode === 'none' && (
            <label className="button">
              🔎 Read a label
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={(e) =>
                  addPhotos(e.target.files).then((added) => {
                    e.target.value = ''
                    if (added[0]) setOcrImage(added[0].blob)
                  })
                }
              />
            </label>
          )}
          <label className="button">
            🖼 Choose photos
            <input type="file" accept="image/*" multiple hidden onChange={(e) => addPhotos(e.target.files).then(() => (e.target.value = ''))} />
          </label>
        </div>
        <p className="muted small">Tap “Aa” on a photo, or scan a label, to read serial numbers, model numbers and other text from it.</p>
      </fieldset>

      <div className="field">
        <label htmlFor="notes">Notes</label>
        <textarea id="notes" rows={4} value={draft.notes} onChange={(e) => update('notes', e.target.value)} />
      </div>

      <div className="actions sticky">
        <button type="button" onClick={() => nav(-1)}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={saving || !draft.name.trim()}>
          Save
        </button>
      </div>

      {camera && (
        <CameraCapture
          title={camera === 'label' ? 'Scan a label' : 'Take photo'}
          onClose={() => setCamera(undefined)}
          onCapture={async (blob) => {
            const mode = camera
            setCamera(undefined)
            const [added] = await addPhotos([blob])
            if (mode === 'label' && added) setOcrImage(added.blob)
          }}
        />
      )}
      {ocrImage && <OcrPanel image={ocrImage} targets={ocrTargets} onApply={applyOcr} onClose={() => setOcrImage(undefined)} />}
      {scanTarget && <BarcodeScanner onResult={onScan} onClose={() => setScanTarget(undefined)} />}
    </form>
  )
}
