import Dexie, { type EntityTable } from 'dexie'
import { fromModel, isSplit, remapCategory, toModel } from './units'

export type AttrType = 'text' | 'number' | 'date' | 'boolean' | 'select' | 'url'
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
}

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
    const existing = new Set((await database.photos.bulkGet((photos.put ?? []).map((p) => p.id))).map((p) => p?.id))
    const added = (photos.put ?? []).filter((p) => !existing.has(p.id))
    if (photos.put?.length) await database.photos.bulkPut(photos.put)
    await track(database, [
      { kind: 'item', id: item.id, deleted: false, updatedAt: item.updatedAt },
      ...added.map((p) => ({ kind: 'photo' as const, id: p.id, deleted: false, updatedAt: p.createdAt })),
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
      const moved = isSplit(item) ? fromModel(remapCategory(toModel(item), cat, undefined), undefined) : remapAttributes(item, cat, undefined)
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
      ...photos.map((p) => ({ kind: 'photo' as const, id: p.id, deleted: false, updatedAt: p.createdAt })),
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
