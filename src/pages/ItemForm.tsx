import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { db, newId, saveItem, nextVersion, type AttrValue, type Item, type Photo } from '../lib/db'
import { resizeImage } from '../lib/photos'
import {
  CORE_FIELDS,
  addUnits,
  cloneForCopy,
  customKey,
  fromModel,
  itemLocations,
  remapCategory,
  removeCustom,
  renameCustom,
  splittableFields,
  toModel,
  unitLabel,
  type FieldInfo,
  type FieldModel,
} from '../lib/units'
import { FieldInput, PerUnitNote } from '../components/FieldInput'
import { UnitsEditor } from '../components/UnitsEditor'
import { BarcodeScanner } from '../components/BarcodeScanner'
import { PhotoImg } from '../components/Thumb'
import { OcrPanel, type OcrTarget } from '../components/OcrPanel'
import { CameraCapture, useCameraMode } from '../components/CameraCapture'

interface Draft {
  name: string
  categoryId: string
  /** Used while nothing is tracked per unit; otherwise the quantity is the number of units. */
  quantity: string
  model: FieldModel
}

const blankModel = (): FieldModel => ({ shared: {}, customs: [], perUnit: [], units: [] })

const coreField = (key: string): FieldInfo => ({
  key,
  label: CORE_FIELDS.find((f) => f.key === key)!.label,
  kind: 'core',
  likelyUnique: key === 'serialNumber',
})

export default function ItemForm() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const copyFrom = params.get('copy')
  const nav = useNavigate()
  const categories = useLiveQuery(() => db.categories.orderBy('name').toArray(), [])
  const locations = useLiveQuery(async () => [...new Set((await db.items.toArray()).flatMap(itemLocations))].sort(), [])

  const [draft, setDraft] = useState<Draft>()
  const [original, setOriginal] = useState<Item>()
  const [photos, setPhotos] = useState<Photo[]>([])
  const [removedPhotos, setRemovedPhotos] = useState<string[]>([])
  const [scanTarget, setScanTarget] = useState<{ key: string; unitId?: string }>()
  const [saving, setSaving] = useState(false)
  const [ocrImage, setOcrImage] = useState<Blob>()
  /** The unit a label scan is for, if it was started from a unit card. */
  const [ocrUnit, setOcrUnit] = useState<string>()
  const [camera, setCamera] = useState<'photo' | 'label'>()
  const [newUnits, setNewUnits] = useState<Set<string>>(new Set())
  const labelInput = useRef<HTMLInputElement>(null)
  const cameraMode = useCameraMode()

  useEffect(() => {
    ;(async () => {
      if (id) {
        const it = await db.items.get(id)
        if (!it) return nav('/', { replace: true })
        setOriginal(it)
        setDraft({ name: it.name, categoryId: it.categoryId ?? '', quantity: String(it.quantity ?? 1), model: toModel(it) })
        setPhotos(await db.photos.where('itemId').equals(id).sortBy('createdAt'))
      } else if (copyFrom) {
        const it = await db.items.get(copyFrom)
        if (!it) return setDraft({ name: '', categoryId: '', quantity: '1', model: blankModel() })
        const cat = await db.categories.get(it.categoryId ?? '')
        const model = toModel(it)
        setDraft({
          name: `${it.name} (copy)`,
          categoryId: it.categoryId ?? '',
          quantity: String(it.quantity ?? 1),
          model: cloneForCopy(model, splittableFields(cat, model.customs)),
        })
      } else {
        setDraft({ name: '', categoryId: params.get('cat') ?? '', quantity: '1', model: blankModel() })
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, copyFrom])

  const setModel = useCallback(
    (fn: (m: FieldModel) => FieldModel) =>
      setDraft((d) => {
        if (!d) return d
        const model = fn(d.model)
        // Merging the last per-unit detail back keeps the count as a plain quantity.
        const quantity = d.model.units.length && !model.units.length ? String(d.model.units.length) : d.quantity
        return { ...d, model, quantity }
      }),
    [],
  )

  /** Sets a detail's value. A per-unit detail goes to the given unit, else the first unit without one (or a new unit). */
  const setField = useCallback(
    (key: string, value: AttrValue | undefined, unitId?: string, append = false) =>
      setModel((m) => {
        if (!m.perUnit.includes(key)) {
          const shared = { ...m.shared }
          const prev = shared[key]
          if (value === undefined) delete shared[key]
          else shared[key] = append && prev ? `${prev}\n${value}` : value
          return { ...m, shared }
        }
        let units = m.units
        let target = units.find((u) => u.id === unitId) ?? units.find((u) => u.values[key] === undefined || u.values[key] === '')
        if (!target) {
          const res = addUnits(m, 1)
          units = res.model.units
          target = units[units.length - 1]
          setNewUnits((s) => new Set([...s, ...res.added]))
        }
        const tid = target.id
        return {
          ...m,
          units: units.map((u) => {
            if (u.id !== tid) return u
            const prev = u.values[key]
            return { ...u, values: { ...u.values, [key]: append && prev ? `${prev}\n${value}` : value! } }
          }),
        }
      }),
    [setModel],
  )

  const onScan = useCallback(
    (v: string) => {
      if (scanTarget) setField(scanTarget.key, v, scanTarget.unitId)
      setScanTarget(undefined)
    },
    [scanTarget, setField],
  )

  if (!draft || !categories) return null
  const { model } = draft
  const category = categories.find((c) => c.id === draft.categoryId)
  const fields = splittableFields(category, model.customs)
  const fieldOf = (key: string) => fields.find((f) => f.key === key)
  const isPerUnit = (key: string) => model.perUnit.includes(key)
  const split = model.units.length > 0
  const quantity = split ? model.units.length : Math.max(0, Math.round(Number(draft.quantity) || 0))
  const customNames = model.customs.map((c) => c.trim()).filter(Boolean)
  const duplicateCustom = customNames.find((n, i) => customNames.indexOf(n) !== i)

  const jumpToUnits = () => document.getElementById('units')?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  /** A shared input for a detail, or a "per unit" note when it's tracked per unit. */
  const shared = (key: string, f: FieldInfo = fieldOf(key) ?? coreField(key)) =>
    isPerUnit(key) ? (
      <PerUnitNote key={key} label={f.label} onJump={jumpToUnits} />
    ) : (
      <FieldInput
        key={key}
        field={f}
        id={key}
        value={model.shared[key]}
        onChange={(v) => setField(key, v)}
        onScan={key === 'serialNumber' || key === 'upc' ? () => setScanTarget({ key }) : undefined}
      />
    )

  const changeCategory = (newCatId: string) => {
    const to = categories.find((c) => c.id === newCatId)
    setDraft({ ...draft, categoryId: newCatId, model: remapCategory(model, category, to) })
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

  /** Starts a label scan, optionally for one unit, using whichever camera this device has. */
  const readLabel = (unitId?: string) => {
    setOcrUnit(unitId)
    if (cameraMode === 'webcam') setCamera('label')
    else labelInput.current?.click()
  }

  const ocrUnitIndex = model.units.findIndex((u) => u.id === ocrUnit)
  const unitName = ocrUnitIndex >= 0 ? unitLabel(model.units[ocrUnitIndex], ocrUnitIndex) : undefined
  const ocrLabel = (key: string, label: string) => (isPerUnit(key) ? (unitName ? `${unitName} ${label}` : `${label} (next unit)`) : label)
  const textAttrs = (category?.attributes ?? []).filter((d) => ['text', 'number', 'url'].includes(d.type))
  const ocrTargets: OcrTarget[] = [
    { key: 'name', label: 'Name' },
    ...(['serialNumber', 'upc', 'price', 'location'] as const).map((k) => ({ key: k, label: ocrLabel(k, coreField(k).label) })),
    ...textAttrs.map((d) => ({ key: `attr:${d.id}`, label: ocrLabel(`a:${d.id}`, d.name) })),
    { key: 'custom', label: '+ Custom attribute…' },
    { key: 'notes', label: 'Add to notes' },
  ]
  // Per-unit details of the unit being scanned come first.
  if (unitName) ocrTargets.sort((a, b) => Number(isPerUnit(fieldKeyOf(b.key))) - Number(isPerUnit(fieldKeyOf(a.key))))

  const applyOcr = (target: string, value: string) => {
    if (target === 'name') return setDraft((d) => d && { ...d, name: value })
    let name: string | undefined
    if (target === 'model') name = 'Model'
    if (target === 'custom') {
      name = prompt('Attribute name', '')?.trim()
      if (!name) return
    }
    let key = fieldKeyOf(target)
    if (name) {
      const def = category?.attributes.find((a) => a.name.trim().toLowerCase() === name!.toLowerCase())
      if (def) key = `a:${def.id}`
      else {
        key = customKey(name)
        if (!model.customs.some((c) => c.trim() === name)) setModel((m) => ({ ...m, customs: [...m.customs, name!] }))
      }
    }
    let v: AttrValue = value
    const def = key.startsWith('a:') ? category?.attributes.find((a) => a.id === key.slice(2)) : undefined
    if (key === 'price' || def?.type === 'number') {
      const n = parseFloat(value.replace(/[^\d.,-]/g, '').replace(',', '.'))
      if (Number.isNaN(n)) return
      v = key === 'price' ? String(n) : n
    }
    setField(key, v, ocrUnit, key === 'notes')
  }

  const removePhoto = (pid: string) => {
    setPhotos((p) => p.filter((x) => x.id !== pid))
    setRemovedPhotos((r) => [...r, pid])
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft.name.trim() || duplicateCustom) return
    setSaving(true)
    const now = Date.now()
    const { quantity: unitCount, ...fieldsOut } = fromModel(model, category)
    const item: Item = {
      id: original?.id ?? newId(),
      name: draft.name.trim(),
      categoryId: draft.categoryId || undefined,
      ...fieldsOut,
      quantity: unitCount ?? quantity,
      createdAt: original?.createdAt ?? now,
      updatedAt: nextVersion(original?.updatedAt),
    }
    await saveItem(item, { put: photos.map((p) => ({ ...p, itemId: item.id })), remove: removedPhotos })
    nav(`/items/${item.id}`, { replace: true })
  }

  const customRow = (name: string, i: number) => {
    const key = customKey(name)
    const f: FieldInfo = { key, label: name || 'Attribute', kind: 'custom', likelyUnique: false }
    return (
      <div className="custom-row" key={i}>
        <input
          placeholder="Name"
          aria-label="Attribute name"
          value={name}
          className={name.trim() && name.trim() === duplicateCustom ? 'invalid' : undefined}
          onChange={(e) => setModel((m) => renameCustom(m, i, e.target.value))}
        />
        {!name.trim() ? (
          <input placeholder="Name it first" aria-label="Attribute value" disabled />
        ) : isPerUnit(key) ? (
          <PerUnitNote label={name} bare onJump={jumpToUnits} />
        ) : (
          <FieldInput field={f} id={`custom-${i}`} bare value={model.shared[key]} onChange={(v) => setField(key, v)} />
        )}
        <button type="button" className="icon-btn" aria-label="Remove attribute" onClick={() => setModel((m) => removeCustom(m, i))}>
          ✕
        </button>
      </div>
    )
  }

  return (
    <form className="page form" onSubmit={onSubmit}>
      <h1>{original ? 'Edit item' : 'New item'}</h1>
      <datalist id="locations">{locations?.map((l) => <option key={l} value={l} />)}</datalist>

      <div className="field">
        <label htmlFor="name">Name *</label>
        <input id="name" required autoFocus={!original} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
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
        {shared('location')}
        {shared('condition')}
        <div className="field">
          <label htmlFor="quantity">Quantity</label>
          {split ? (
            <button type="button" className="per-unit-note" id="quantity" onClick={jumpToUnits}>
              {model.units.length} unit{model.units.length === 1 ? '' : 's'} ↓
            </button>
          ) : (
            <input
              id="quantity"
              type="number"
              inputMode="numeric"
              min={0}
              value={draft.quantity}
              onChange={(e) => setDraft({ ...draft, quantity: e.target.value })}
            />
          )}
        </div>
        {shared('price')}
        {shared('purchaseDate')}
        {shared('serialNumber')}
        {shared('upc')}
      </div>

      {(quantity >= 2 || split) && (
        <UnitsEditor
          model={model}
          setModel={setModel}
          fields={fields}
          quantity={quantity}
          newUnits={newUnits}
          onAdded={(ids) => {
            setNewUnits((s) => new Set([...s, ...ids]))
            setTimeout(() => {
              const card = document.getElementById(`unit-${ids[0]}`)
              card?.scrollIntoView({ behavior: 'smooth', block: 'center' })
              card?.querySelector<HTMLInputElement>('.grid2 input, .grid2 select')?.focus({ preventScroll: true })
            }, 50)
          }}
          onScan={(unitId, key) => setScanTarget({ key, unitId })}
          onReadLabel={readLabel}
        />
      )}

      {category && category.attributes.length > 0 && (
        <fieldset>
          <legend>{category.name} details</legend>
          <div className="grid2">{category.attributes.map((def) => shared(`a:${def.id}`))}</div>
        </fieldset>
      )}

      <fieldset>
        <legend>Custom attributes</legend>
        {model.customs.map(customRow)}
        {duplicateCustom && <p className="small error">Two attributes are named “{duplicateCustom}”. Rename one to save.</p>}
        <button type="button" onClick={() => setModel((m) => ({ ...m, customs: [...m.customs, ''] }))}>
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
                <button
                  type="button"
                  className="icon-btn read"
                  aria-label="Read text from photo"
                  title="Read text"
                  onClick={() => {
                    setOcrUnit(undefined)
                    setOcrImage(p.blob)
                  }}
                >
                  Aa
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="actions wrap photo-actions">
          {cameraMode === 'native' && (
            <label className="button primary">
              📷 Take photo
              <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => addPhotos(e.target.files).then(() => (e.target.value = ''))} />
            </label>
          )}
          {cameraMode === 'webcam' && (
            <button type="button" className="primary" onClick={() => setCamera('photo')}>
              📷 Take photo
            </button>
          )}
          <button type="button" onClick={() => readLabel()}>
            🔎 {cameraMode === 'none' ? 'Read a label' : 'Scan a label'}
          </button>
          <label className="button">
            🖼 Choose photos
            <input type="file" accept="image/*" multiple hidden onChange={(e) => addPhotos(e.target.files).then(() => (e.target.value = ''))} />
          </label>
        </div>
        {/* Shared by every "scan a label" button: opens the camera on phones, a file picker elsewhere. */}
        <input
          ref={labelInput}
          type="file"
          accept="image/*"
          capture={cameraMode === 'native' ? 'environment' : undefined}
          hidden
          onChange={(e) =>
            addPhotos(e.target.files).then((added) => {
              e.target.value = ''
              if (added[0]) setOcrImage(added[0].blob)
            })
          }
        />
        <p className="muted small">Tap “Aa” on a photo, or scan a label, to read serial numbers, model numbers and other text from it.</p>
      </fieldset>

      {isPerUnit('notes') ? (
        <PerUnitNote label="Notes" onJump={jumpToUnits} />
      ) : (
        <FieldInput field={coreField('notes')} id="notes" value={model.shared.notes} onChange={(v) => setField('notes', v)} />
      )}

      <div className="actions sticky">
        <button type="button" onClick={() => nav(-1)}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={saving || !draft.name.trim() || !!duplicateCustom}>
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
      {ocrImage && (
        <OcrPanel
          image={ocrImage}
          targets={ocrTargets}
          onApply={applyOcr}
          onClose={() => {
            setOcrImage(undefined)
            setOcrUnit(undefined)
          }}
        />
      )}
      {scanTarget && <BarcodeScanner onResult={onScan} onClose={() => setScanTarget(undefined)} />}
    </form>
  )
}

/** OCR target keys use `attr:<id>` for category details; field keys use `a:<id>`. */
function fieldKeyOf(target: string) {
  return target.startsWith('attr:') ? `a:${target.slice(5)}` : target
}
