import Dexie, { type EntityTable } from 'dexie'
import { fromModel, remapCategory, toModel } from './units'
import { formatPrice } from './format'

export type AttrType = 'text' | 'number' | 'currency' | 'date' | 'boolean' | 'select' | 'url' | 'photo' | 'ocr'

/**
 * Attribute types:
 *   currency → a money amount (stored as a number, shown in the currency chosen in Settings)
 *   photo    → the id of a Photo with `attr: true` (e.g. a receipt), shown only in that field
 *   ocr      → text read from a photo, which the user can also type or correct by hand
 */
export const ATTR_TYPES: { value: AttrType; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'currency', label: 'Dollars' },
  { value: 'date', label: 'Date' },
  { value: 'boolean', label: 'Yes / No' },
  { value: 'select', label: 'Choice list' },
  { value: 'url', label: 'Link' },
  { value: 'photo', label: 'Photo' },
  { value: 'ocr', label: 'Text from photo' },
]
/** Custom attributes have no options list or checkbox, so they skip those two types. */
export const CUSTOM_ATTR_TYPES = ATTR_TYPES.filter((t) => t.value !== 'select' && t.value !== 'boolean')
export type AttrValue = string | number | boolean

export interface AttributeDef {
  id: string
  name: string
  type: AttrType
  /** Choices for `select` attributes. */
  options?: string[]
}

export interface Category {
  id: string
  name: string
  attributes: AttributeDef[]
  createdAt: number
  updatedAt: number
}

export const CONDITIONS = ['New', 'Like new', 'Good', 'Fair', 'Poor', 'Broken'] as const
export type Condition = (typeof CONDITIONS)[number]

export interface CustomAttribute {
  name: string
  value: string
  /** Missing means text. */
  type?: AttrType
}

/** One physical unit of an item tracked per unit. Holds values for the item's per-unit details. */
export interface Unit {
  id: string
  /** Optional short name, e.g. "Kitchen" or "Dad's". */
  label?: string
  /** Keyed like Item.perUnit: core field name, `a:<attributeId>` or `c:<custom name>`. */
  values: Record<string, AttrValue>
}

export interface Item {
  id: string
  name: string
  categoryId?: string
  serialNumber?: string
  upc?: string
  price?: number
  purchaseDate?: string
  location?: string
  condition?: Condition
  quantity: number
  notes?: string
  /** Values for the category's attributes, keyed by AttributeDef.id. */
  attributes: Record<string, AttrValue>
  /** Free-form per-item attributes. */
  customAttributes: CustomAttribute[]
  /** The photo shown first on the item page and as its thumbnail. Missing means the oldest shared photo. */
  featuredPhotoId?: string
  /** Details tracked separately for each unit (see lib/units.ts). When set, quantity = units.length. */
  perUnit?: string[]
  units?: Unit[]
  createdAt: number
  updatedAt: number
}

export interface Photo {
  id: string
  itemId: string
  blob: Blob
  createdAt: number
  /** Version of the photo's details (unit, role); missing means createdAt. */
  updatedAt?: number
  /** The unit this photo shows, when photos are tracked per unit. */
  unitId?: string
  /** True for a photo attribute's value (e.g. a receipt): not shown in the gallery. */
  attr?: boolean
  /** Set when the picture itself was edited (cropped/rotated), so other devices fetch the new file. */
  fileVersion?: number
  /** What the photo shows, e.g. "serial label", "receipt"; searchable. */
  tags?: string[]
}

const sameTags = (a?: string[], b?: string[]) => (a ?? []).join('\u0000') === (b ?? []).join('\u0000')

export const photoVersion = (p: Pick<Photo, 'createdAt' | 'updatedAt'>) => p.updatedAt ?? p.createdAt

// Database name predates the HomeVault name; keep it so existing data is preserved.
export type RecordKind = 'item' | 'category' | 'photo'

/** A local change waiting to be uploaded to the shared vault. */
export interface OutboxEntry {
  key: string // `${kind}:${id}`
  kind: RecordKind
  id: string
  deleted: boolean
  /** Version time of the change (item/category updatedAt, photo createdAt, or deletion time). */
  updatedAt: number
}

export interface MetaEntry {
  key: string
  value: unknown
}

export type HomeVaultDB = Dexie & {
  items: EntityTable<Item, 'id'>
  categories: EntityTable<Category, 'id'>
  photos: EntityTable<Photo, 'id'>
  outbox: EntityTable<OutboxEntry, 'key'>
  meta: EntityTable<MetaEntry, 'key'>
}

// Database name predates the HomeVault name; keep it so existing data is preserved.
export function openDatabase(name = 'personal-inventory'): HomeVaultDB {
  const d = new Dexie(name) as HomeVaultDB
  d.version(1).stores({
    items: 'id, name, categoryId, location, upc, serialNumber, updatedAt',
    categories: 'id, name',
    photos: 'id, itemId, createdAt',
  })
  d.version(2).stores({ outbox: 'key, updatedAt', meta: 'key' })
  return d
}

export const db = openDatabase()

export const newId = () => crypto.randomUUID()

/**
 * Version time for a change: now, but always later than the version being replaced, so an
 * edit or delete still wins if another device's clock ran ahead.
 */
export const nextVersion = (previous?: number) => Math.max(Date.now(), (previous ?? 0) + 1)

// ---------- change tracking for sync ----------
// All app writes go through the functions below so that, when a shared vault is connected,
// each change is recorded in the outbox inside the same transaction as the change itself.

let trackChanges = false
export const isTrackingChanges = () => trackChanges
/** Turned on by the sync engine while this device is connected to a vault. */
export function setChangeTracking(on: boolean) {
  trackChanges = on
}

/** Fires after any local write, so sync can push soon. */
export const localChanges = new EventTarget()
const changed = () => localChanges.dispatchEvent(new Event('change'))

async function track(database: HomeVaultDB, entries: Omit<OutboxEntry, 'key'>[]) {
  if (!trackChanges || entries.length === 0) return
  await database.outbox.bulkPut(entries.map((e) => ({ ...e, key: `${e.kind}:${e.id}` })))
}

/** Saves an item plus photo additions/removals in one transaction. */
export async function saveItem(item: Item, photos: { put?: Photo[]; remove?: string[] } = {}, database = db) {
  const now = Date.now()
  await database.transaction('rw', [database.items, database.photos, database.outbox], async () => {
    await database.items.put(item)
    if (photos.remove?.length) await database.photos.bulkDelete(photos.remove)
    const before = new Map(
      (await database.photos.bulkGet((photos.put ?? []).map((p) => p.id))).filter((p): p is Photo => !!p).map((p) => [p.id, p]),
    )
    // New photos, and existing ones moved to another unit or role, are uploaded (with a new version).
    const changedPhotos: Photo[] = []
    for (const p of photos.put ?? []) {
      const old = before.get(p.id)
      if (!old) changedPhotos.push(p)
      else if ((old.fileVersion ?? 0) !== (p.fileVersion ?? 0)) changedPhotos.push({ ...p, updatedAt: nextVersion(Math.max(photoVersion(old), p.fileVersion ?? 0)) })
      else if ((old.unitId ?? '') !== (p.unitId ?? '') || !!old.attr !== !!p.attr || !sameTags(old.tags, p.tags)) {
        changedPhotos.push({ ...p, blob: old.blob, updatedAt: nextVersion(photoVersion(old)) })
      }
    }
    if (changedPhotos.length) await database.photos.bulkPut(changedPhotos)
    await track(database, [
      { kind: 'item', id: item.id, deleted: false, updatedAt: item.updatedAt },
      ...changedPhotos.map((p) => ({ kind: 'photo' as const, id: p.id, deleted: false, updatedAt: photoVersion(p) })),
      ...(photos.remove ?? []).map((id) => ({ kind: 'photo' as const, id, deleted: true, updatedAt: now })),
    ])
  })
  changed()
}

export async function deleteItem(id: string, database = db) {
  await database.transaction('rw', [database.items, database.photos, database.outbox], async () => {
    const now = nextVersion((await database.items.get(id))?.updatedAt)
    const photoIds = (await database.photos.where('itemId').equals(id).primaryKeys()) as string[]
    await database.photos.bulkDelete(photoIds)
    await database.items.delete(id)
    await track(database, [
      { kind: 'item', id, deleted: true, updatedAt: now },
      ...photoIds.map((pid) => ({ kind: 'photo' as const, id: pid, deleted: true, updatedAt: now })),
    ])
  })
  changed()
}

export async function saveCategory(cat: Category, database = db) {
  await database.transaction('rw', [database.categories, database.outbox], async () => {
    await database.categories.put(cat)
    await track(database, [{ kind: 'category', id: cat.id, deleted: false, updatedAt: cat.updatedAt }])
  })
  changed()
}

/** Deletes a category. Items keep their data: category values move to custom attributes. */
export async function deleteCategory(id: string, database = db) {
  await database.transaction('rw', [database.items, database.categories, database.outbox], async () => {
    const cat = await database.categories.get(id)
    if (!cat) return
    const items = await database.items.where('categoryId').equals(id).toArray()
    const now = nextVersion(Math.max(cat.updatedAt, ...items.map((i) => i.updatedAt)))
    for (const item of items) {
      const moved = fromModel(remapCategory(toModel(item), cat, undefined), undefined)
      await database.items.put({ ...item, ...moved, categoryId: undefined, updatedAt: now })
    }
    await database.categories.delete(id)
    await track(database, [
      { kind: 'category', id, deleted: true, updatedAt: now },
      ...items.map((i) => ({ kind: 'item' as const, id: i.id, deleted: false, updatedAt: now })),
    ])
  })
  changed()
}

/** Queues every local record for upload (used when a device first joins or creates a vault). */
export async function trackEverything(database = db) {
  await database.transaction('rw', [database.items, database.categories, database.photos, database.outbox], async () => {
    const [items, cats, photos] = await Promise.all([
      database.items.toArray(),
      database.categories.toArray(),
      database.photos.toArray(),
    ])
    const wasOn = trackChanges
    trackChanges = true
    await track(database, [
      ...cats.map((c) => ({ kind: 'category' as const, id: c.id, deleted: false, updatedAt: c.updatedAt })),
      ...items.map((i) => ({ kind: 'item' as const, id: i.id, deleted: false, updatedAt: i.updatedAt })),
      ...photos.map((p) => ({ kind: 'photo' as const, id: p.id, deleted: false, updatedAt: photoVersion(p) })),
    ])
    trackChanges = wasOn
  })
  changed()
}

/** Records changes made by bulk operations such as backup import. */
export async function trackChangesFor(entries: Omit<OutboxEntry, 'key'>[], database = db) {
  await database.transaction('rw', database.outbox, () => track(database, entries))
  changed()
}

export function formatAttrValue(def: AttributeDef | undefined, v: AttrValue | undefined): string {
  if (v === undefined || v === '') return ''
  if (def?.type === 'boolean' || typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (def?.type === 'currency') {
    const n = typeof v === 'number' ? v : Number(v)
    return Number.isNaN(n) ? String(v) : formatPrice(n)
  }
  if (def?.type === 'photo') return 'Photo'
  return String(v)
}

/**
 * Re-keys an item's attribute values when it moves from one category to another.
 * Values whose attribute name exists in the new category (case-insensitive) carry over;
 * the rest become custom attributes so nothing is silently lost.
 */
export function remapAttributes(
  item: Pick<Item, 'attributes' | 'customAttributes'>,
  from: Category | undefined,
  to: Category | undefined,
): Pick<Item, 'attributes' | 'customAttributes'> {
  if (from?.id === to?.id) return item
  const attributes: Record<string, AttrValue> = {}
  const customAttributes = [...item.customAttributes]
  const byName = new Map((to?.attributes ?? []).map((d) => [d.name.trim().toLowerCase(), d]))
  for (const def of from?.attributes ?? []) {
    const v = item.attributes[def.id]
    if (v === undefined || v === '') continue
    const target = byName.get(def.name.trim().toLowerCase())
    if (target) attributes[target.id] = v
    else customAttributes.push({ name: def.name, value: formatAttrValue(def, v) })
  }
  return { attributes, customAttributes }
}
