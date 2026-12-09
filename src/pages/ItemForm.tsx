import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { CUSTOM_ATTR_TYPES, db, newId, saveItem, nextVersion, type AttrType, type AttrValue, type Item, type Photo } from '../lib/db'
import { pickFeatured, resizeImage } from '../lib/photos'
import {
  CORE_FIELDS,
  PHOTOS_KEY,
  addUnits,
  cloneForCopy,
  customKey,
  fromModel,
  itemLocations,
  remapCategory,
  removeCustom,
  renameCustom,
  setCustomType,
  splitField,
  splittableFields,
  toModel,
  unitLabel,
  unsplitField,
  type CustomDef,
  type FieldInfo,
  type FieldModel,
} from '../lib/units'
import { FieldInput, PerUnitNote } from '../components/FieldInput'
import { UnitsEditor, confirmMerge } from '../components/UnitsEditor'
import { BarcodeScanner } from '../components/BarcodeScanner'
import { PhotoImg } from '../components/Thumb'
import { OcrPanel, type OcrTarget } from '../components/OcrPanel'
import { CameraCapture, useCameraMode } from '../components/CameraCapture'
import { PhotoEditor } from '../components/PhotoEditor'
import { PhotoTagsSheet } from '../components/PhotoTags'
import { SuggestInput } from '../components/SuggestInput'
import { useFieldNameVocabulary, useTagVocabulary } from '../components/vocabHooks'
import { PhotoFieldsContext, type FieldTarget, type PhotoFields } from '../components/photoFields'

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
  /** A "text from photo" field being filled from a scan. */
  const [ocrField, setOcrField] = useState<FieldTarget & { label: string }>()
  /** The photo the user picked to show first; undefined means the default (oldest shared photo). */
  const [featured, setFeatured] = useState<string>()
  /** The photo open in the crop & rotate editor. */
  const [editingPhoto, setEditingPhoto] = useState<string>()
  /** The photo whose tags are being edited. */
  const [taggingPhoto, setTaggingPhoto] = useState<string>()
  const tagVocab = useTagVocabulary()
  const fieldVocab = useFieldNameVocabulary()
  const [camera, setCamera] = useState<'photo' | 'label'>()
  const [newUnits, setNewUnits] = useState<Set<string>>(new Set())
  /** What the next captured or picked photo is for. */
  const capture = useRef<Capture>({ purpose: 'gallery' })
  const labelInput = useRef<HTMLInputElement>(null)
  const pickInput = useRef<HTMLInputElement>(null)
  const cameraMode = useCameraMode()

  useEffect(() => {
    ;(async () => {
      if (id) {
        const it = await db.items.get(id)
        if (!it) return nav('/', { replace: true })
        setOriginal(it)
        setDraft({ name: it.name, categoryId: it.categoryId ?? '', quantity: String(it.quantity ?? 1), model: toModel(it) })
        setFeatured(it.featuredPhotoId)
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
  const customNames = model.customs.map((c) => c.name.trim()).filter(Boolean)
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

  const photosPerUnit = isPerUnit(PHOTOS_KEY)
  const unitIds = new Set(model.units.map((u) => u.id))
  /** The unit a new photo belongs to: only when photos are tracked per unit. */
  const photoUnit = (unitId?: string) => (photosPerUnit && unitId && unitIds.has(unitId) ? unitId : undefined)

  const addPhotos = async (files: Iterable<Blob> | ArrayLike<Blob> | null, extra: Pick<Photo, 'unitId' | 'attr'> = {}): Promise<Photo[]> => {
    if (!files) return []
    const added: Photo[] = []
    for (const f of Array.from(files)) {
      const photo: Photo = { id: newId(), itemId: id ?? '', blob: await resizeImage(f), createdAt: Date.now() + added.length }
      if (extra.unitId) photo.unitId = extra.unitId
      if (extra.attr) photo.attr = true
      added.push(photo)
    }
    setPhotos((p) => [...p, ...added])
    return added
  }

  /**
   * Opens the camera or photo picker. Label and text scans go straight to the camera on phones;
   * photo fields and unit photos let the phone offer its camera or library.
   */
  const startCapture = (c: Capture) => {
    capture.current = c
    if (cameraMode === 'webcam' && (c.purpose === 'label' || c.purpose === 'ocr')) setCamera('label')
    else if (c.purpose === 'label' || c.purpose === 'ocr') labelInput.current?.click()
    else {
      if (pickInput.current) pickInput.current.multiple = c.purpose === 'unitPhoto'
      pickInput.current?.click()
    }
  }

  /** Handles photos from the camera or picker according to what they were taken for. */
  const onCaptured = async (files: Iterable<Blob> | ArrayLike<Blob> | null) => {
    const c = capture.current
    capture.current = { purpose: 'gallery' }
    if (c.purpose === 'photo') {
      const [p] = await addPhotos(files ? [Array.from(files)[0]] : null, { attr: true })
      if (p) setField(c.key!, p.id, c.unitId)
      return
    }
    const added = await addPhotos(files, { unitId: photoUnit(c.unitId) })
    if (!added[0]) return
    if (c.purpose === 'label') {
      setOcrUnit(c.unitId)
      setOcrImage(added[0].blob)
    } else if (c.purpose === 'ocr') {
      setOcrField({ key: c.key!, unitId: c.unitId, label: c.label! })
      setOcrImage(added[0].blob)
    }
  }

  const readLabel = (unitId?: string) => startCapture({ purpose: 'label', unitId })

  const photoFields: PhotoFields = {
    photo: (pid) => photos.find((p) => p.id === pid)?.blob,
    pickPhoto: (t) => startCapture({ purpose: 'photo', ...t }),
    scanText: (t, label) => startCapture({ purpose: 'ocr', ...t, label }),
    editPhoto: (pid) => setEditingPhoto(pid),
  }
  const photoBeingEdited = photos.find((p) => p.id === editingPhoto)

  const ocrUnitIndex = model.units.findIndex((u) => u.id === ocrUnit)
  const unitName = ocrUnitIndex >= 0 ? unitLabel(model.units[ocrUnitIndex], ocrUnitIndex) : undefined
  const ocrLabel = (key: string, label: string) => (isPerUnit(key) ? (unitName ? `${unitName} ${label}` : `${label} (next unit)`) : label)
  const textAttrs = (category?.attributes ?? []).filter((d) => ['text', 'number', 'currency', 'url', 'ocr'].includes(d.type))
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
        if (!model.customs.some((c) => c.name.trim() === name)) setModel((m) => ({ ...m, customs: [...m.customs, { name: name!, type: 'text' }] }))
      }
    }
    let v: AttrValue = value
    const type = fieldOf(key)?.def?.type
    if (type === 'photo') return
    if (key === 'price' || type === 'number' || type === 'currency') {
      const n = parseFloat(value.replace(/[^\d.,-]/g, '').replace(',', '.'))
      if (Number.isNaN(n)) return
      v = type === 'number' ? n : String(n)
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
    // Photo fields' photos that are no longer used are deleted; unit photos whose unit is gone become shared.
    const photoKeys = fields.filter((f) => f.def?.type === 'photo').map((f) => f.key)
    const used = new Set<unknown>()
    for (const k of photoKeys) {
      used.add(model.shared[k])
      for (const u of fieldsOut.units ?? []) used.add(u.values[k])
    }
    const keptUnits = new Set((fieldsOut.perUnit ?? []).includes(PHOTOS_KEY) ? (fieldsOut.units ?? []).map((u) => u.id) : [])
    const unusedAttrPhotos = photos.filter((p) => p.attr && !used.has(p.id)).map((p) => p.id)
    const keptPhotos = photos
      .filter((p) => !unusedAttrPhotos.includes(p.id))
      .map((p) => {
        if (!p.unitId || keptUnits.has(p.unitId)) return p
        const rest = { ...p }
        delete rest.unitId
        return rest
      })
    const item: Item = {
      id: original?.id ?? newId(),
      name: draft.name.trim(),
      categoryId: draft.categoryId || undefined,
      ...fieldsOut,
      quantity: unitCount ?? quantity,
      featuredPhotoId: keptPhotos.some((p) => p.id === featured && !p.attr) ? featured : undefined,
      createdAt: original?.createdAt ?? now,
      updatedAt: nextVersion(original?.updatedAt),
    }
    await saveItem(item, { put: keptPhotos.map((p) => ({ ...p, itemId: item.id })), remove: [...removedPhotos, ...unusedAttrPhotos] })
    nav(`/items/${item.id}`, { replace: true })
  }

  const customRow = (c: CustomDef, i: number) => {
    const name = c.name
    const key = customKey(name)
    const f: FieldInfo = fieldOf(key) ?? { key, label: name || 'Attribute', kind: 'custom', likelyUnique: false }
    return (
      <div className="custom-attr" key={i}>
        <div className="custom-head">
          <SuggestInput
            placeholder="Name"
            ariaLabel="Attribute name"
            value={name}
            className={name.trim() && name.trim() === duplicateCustom ? 'invalid' : undefined}
            vocab={fieldVocab}
            exclude={model.customs.filter((_, j) => j !== i).map((x) => x.name)}
            hintCloseMatch
            onChange={(v) => setModel((m) => renameCustom(m, i, v))}
            onPick={(e) =>
              setModel((m) => {
                let next = renameCustom(m, i, e.value)
                // A known field name brings its usual type, unless a value was already entered.
                const usualType = CUSTOM_ATTR_TYPES.find((t) => t.value === e.type)?.value
                const hasValue = next.shared[customKey(e.value)] !== undefined || next.perUnit.includes(customKey(e.value))
                if (usualType && usualType !== next.customs[i].type && !hasValue) next = setCustomType(next, i, usualType)
                return next
              })
            }
          />
          <select aria-label="Attribute type" value={c.type} onChange={(e) => setModel((m) => setCustomType(m, i, e.target.value as AttrType))}>
            {CUSTOM_ATTR_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <button type="button" className="icon-btn" aria-label="Remove attribute" onClick={() => setModel((m) => removeCustom(m, i))}>
            ✕
          </button>
        </div>
        {!name.trim() ? (
          <input placeholder="Name it first" aria-label="Attribute value" disabled />
        ) : isPerUnit(key) ? (
          <PerUnitNote label={name} bare onJump={jumpToUnits} />
        ) : (
          <FieldInput field={f} id={`custom-${i}`} bare value={model.shared[key]} onChange={(v) => setField(key, v)} />
        )}
        {name.trim() && (quantity >= 2 || split) && (
          <label className="check small per-unit-toggle">
            <input
              type="checkbox"
              checked={isPerUnit(key)}
              onChange={(e) => {
                if (e.target.checked) setModel((m) => splitField(m, key, quantity, f.likelyUnique))
                else if (confirmMerge(model, f)) setModel((m) => unsplitField(m, key))
              }}
            />
            Different for each unit
          </label>
        )}
      </div>
    )
  }

  /** A photo thumbnail with remove and read-text buttons, and a unit picker when photos are per unit. */
  const featuredPhoto = pickFeatured(photos, featured)
  const photoCell = (p: Photo) => (
    <div key={p.id} className="photo-tile">
      <div className={`photo-cell${p.id === featuredPhoto?.id ? ' featured' : ''}`}>
        <PhotoImg blob={p.blob} alt="" />
        <button
          type="button"
          className="icon-btn star"
          aria-pressed={p.id === featuredPhoto?.id}
          aria-label={p.id === featuredPhoto?.id ? 'Featured photo' : 'Make this the featured photo'}
          title={p.id === featuredPhoto?.id ? 'Featured photo' : 'Feature this photo'}
          onClick={() => setFeatured(p.id)}
        >
          {p.id === featuredPhoto?.id ? '★' : '☆'}
        </button>
        <button type="button" className="icon-btn remove" aria-label="Remove photo" onClick={() => removePhoto(p.id)}>
          ✕
        </button>
        <button type="button" className="icon-btn edit" aria-label="Crop or rotate photo" title="Crop & rotate" onClick={() => setEditingPhoto(p.id)}>
          ✎
        </button>
        <button
          type="button"
          className="icon-btn read"
          aria-label="Read text from photo"
          title="Read text"
          onClick={() => {
            setOcrUnit(photoUnit(p.unitId))
            setOcrImage(p.blob)
          }}
        >
          Aa
        </button>
        {photosPerUnit && (
          <select
            className="photo-unit"
            aria-label="Photo belongs to"
            value={p.unitId && unitIds.has(p.unitId) ? p.unitId : ''}
            onChange={(e) =>
              setPhotos((all) =>
                all.map((x) => {
                  if (x.id !== p.id) return x
                  const next = { ...x }
                  if (e.target.value) next.unitId = e.target.value
                  else delete next.unitId
                  return next
                }),
              )
            }
          >
            <option value="">Shared</option>
            {model.units.map((u, i) => (
              <option key={u.id} value={u.id}>
                Unit {unitLabel(u, i)}
              </option>
            ))}
          </select>
        )}
      </div>
      <button
        type="button"
        className={`photo-tags${p.tags?.length ? '' : ' empty'}`}
        onClick={() => setTaggingPhoto(p.id)}
        aria-label={`Tags: ${p.tags?.join(', ') || 'none'}. Edit tags`}
      >
        {p.tags?.length ? p.tags.join(', ') : '+ Tags'}
      </button>
    </div>
  )
  const photoBeingTagged = photos.find((p) => p.id === taggingPhoto)
  const galleryPhotos = photos.filter((p) => !p.attr && !photoUnit(p.unitId))
  const unitPhotoList = (unitId: string) => photos.filter((p) => !p.attr && p.unitId === unitId)

  return (
    <PhotoFieldsContext.Provider value={photoFields}>
      <form className="page form" onSubmit={onSubmit}>
        <h1>{original ? 'Edit item' : 'New item'}</h1>
        <datalist id="locations">
          {locations?.map((l) => (
            <option key={l} value={l} />
          ))}
        </datalist>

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
            unitHasPhotos={(uid) => unitPhotoList(uid).length > 0}
            unitPhotos={(uid) => (
              <div className="unit-photos">
                {unitPhotoList(uid).length > 0 && <div className="photo-grid">{unitPhotoList(uid).map(photoCell)}</div>}
                <button type="button" onClick={() => startCapture({ purpose: 'unitPhoto', unitId: uid })}>
                  📷 Add photo
                </button>
              </div>
            )}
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
          <button type="button" onClick={() => setModel((m) => ({ ...m, customs: [...m.customs, { name: '', type: 'text' }] }))}>
            + Add attribute
          </button>
        </fieldset>

        <fieldset>
          <legend>{photosPerUnit ? 'Shared photos' : 'Photos'}</legend>
          {photosPerUnit && <p className="muted small">Photos of a single unit are kept with that unit. These are shared by all of them.</p>}
          {galleryPhotos.length > 0 && <div className="photo-grid">{galleryPhotos.map(photoCell)}</div>}
          <div className="actions wrap photo-actions">
            {cameraMode === 'native' && (
              <label className="button primary">
                📷 Take photo
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  hidden
                  onChange={(e) => addPhotos(e.target.files).then(() => (e.target.value = ''))}
                />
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
            onChange={(e) => onCaptured(e.target.files).then(() => (e.target.value = ''))}
          />
          {/* Photo fields and unit photos: phones offer the camera or the photo library. */}
          <input ref={pickInput} type="file" accept="image/*" hidden onChange={(e) => onCaptured(e.target.files).then(() => (e.target.value = ''))} />
          <p className="muted small">
            Tap ★ to choose the featured photo, shown at the top of the item. Tag photos so search can find them. Tap “Aa”, or scan a label, to read serial
            numbers, model numbers and other text.
          </p>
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
              if (mode === 'label') await onCaptured([blob])
              else await addPhotos([blob])
            }}
          />
        )}
        {ocrImage && (
          <OcrPanel
            image={ocrImage}
            single={!!ocrField}
            targets={ocrField ? [{ key: 'field', label: ocrField.label }] : ocrTargets}
            onApply={ocrField ? (_, value) => setField(ocrField.key, value, ocrField.unitId) : applyOcr}
            onClose={() => {
              setOcrImage(undefined)
              setOcrUnit(undefined)
              setOcrField(undefined)
            }}
          />
        )}
        {scanTarget && <BarcodeScanner onResult={onScan} onClose={() => setScanTarget(undefined)} />}
        {photoBeingTagged && (
          <PhotoTagsSheet
            photo={photoBeingTagged.blob}
            tags={photoBeingTagged.tags ?? []}
            vocab={tagVocab}
            onChange={(tags) => setPhotos((all) => all.map((x) => (x.id === photoBeingTagged.id ? { ...x, tags } : x)))}
            onClose={() => setTaggingPhoto(undefined)}
          />
        )}
        {photoBeingEdited && (
          <PhotoEditor
            image={photoBeingEdited.blob}
            title="Crop & rotate"
            onClose={() => setEditingPhoto(undefined)}
            onSave={(blob) => {
              setPhotos((all) => all.map((x) => (x.id === photoBeingEdited.id ? { ...x, blob, fileVersion: nextVersion(x.fileVersion) } : x)))
              setEditingPhoto(undefined)
            }}
          />
        )}
      </form>
    </PhotoFieldsContext.Provider>
  )
}

interface Capture {
  purpose: 'gallery' | 'label' | 'ocr' | 'photo' | 'unitPhoto'
  key?: string
  unitId?: string
  label?: string
}

/** OCR target keys use `attr:<id>` for category details; field keys use `a:<id>`. */
function fieldKeyOf(target: string) {
  return target.startsWith('attr:') ? `a:${target.slice(5)}` : target
}
