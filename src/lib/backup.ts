import { db, isTrackingChanges, photoVersion, trackChangesFor, type AttrValue, type Category, type Item, type OutboxEntry, type Photo, type Unit } from './db'
import { isSplit, sharedValue, unitLabel, unitValue } from './units'

export const BACKUP_FORMAT = 'personal-inventory-backup'
export const BACKUP_VERSION = 1

interface PhotoJSON {
  id: string
  itemId: string
  type: string
  data: string // base64
  createdAt: number
  updatedAt?: number
  unitId?: string
  attr?: boolean
  fileVersion?: number
  tags?: string[]
}

export interface Backup {
  format: typeof BACKUP_FORMAT
  version: number
  exportedAt: string
  categories: Category[]
  items: Item[]
  photos: PhotoJSON[]
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(bin)
}

function base64ToBlob(data: string, type: string): Blob {
  const bin = atob(data)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type })
}

export async function exportBackup(includePhotos = true): Promise<Backup> {
  const [categories, items, photos] = await Promise.all([
    db.categories.toArray(),
    db.items.toArray(),
    includePhotos ? db.photos.toArray() : Promise.resolve([]),
  ])
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    categories,
    items,
    photos: await Promise.all(
      photos.map(async (p) => ({
        id: p.id,
        itemId: p.itemId,
        type: p.blob.type || 'image/jpeg',
        data: await blobToBase64(p.blob),
        createdAt: p.createdAt,
        ...(p.updatedAt !== undefined && { updatedAt: p.updatedAt }),
        ...(p.unitId && { unitId: p.unitId }),
        ...(p.attr && { attr: true }),
        ...(p.fileVersion && { fileVersion: p.fileVersion }),
        ...(p.tags?.length && { tags: p.tags }),
      })),
    ),
  }
}

/**
 * Imports a backup. `merge` upserts by id (newer `updatedAt` wins for items/categories);
 * `replace` wipes local data first.
 */
export async function importBackup(raw: unknown, mode: 'merge' | 'replace') {
  const b = raw as Partial<Backup>
  if (!b || b.format !== BACKUP_FORMAT || !Array.isArray(b.items) || !Array.isArray(b.categories)) {
    throw new Error('Not a HomeVault backup file.')
  }
  if ((b.version ?? 0) > BACKUP_VERSION) {
    throw new Error('This backup was made by a newer version of the app.')
  }
  let photos: Photo[] = (b.photos ?? []).map((p) => ({
    id: p.id,
    itemId: p.itemId,
    blob: base64ToBlob(p.data, p.type),
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    unitId: p.unitId,
    attr: p.attr,
    fileVersion: p.fileVersion,
    tags: p.tags,
  }))
  let { categories, items } = b as Backup
  const syncing = isTrackingChanges()
  if (mode === 'replace' && syncing) {
    // A restore should win over the shared vault's current versions, so stamp it as the newest change.
    const now = Date.now()
    categories = categories.map((c) => ({ ...c, updatedAt: now }))
    items = items.map((i) => ({ ...i, updatedAt: now }))
    photos = [...photos].sort((x, y) => x.createdAt - y.createdAt).map((p, i) => ({ ...p, createdAt: now + i, updatedAt: undefined }))
  }
  const asEntries = (deleted: boolean, now = Date.now()): Omit<OutboxEntry, 'key'>[] => [
    ...categories.map((c) => ({ kind: 'category' as const, id: c.id, deleted, updatedAt: deleted ? now : c.updatedAt })),
    ...items.map((i) => ({ kind: 'item' as const, id: i.id, deleted, updatedAt: deleted ? now : i.updatedAt })),
    ...photos.map((p) => ({ kind: 'photo' as const, id: p.id, deleted, updatedAt: deleted ? now : photoVersion(p) })),
  ]
  await db.transaction('rw', [db.items, db.categories, db.photos, db.outbox], async () => {
    if (mode === 'replace') {
      if (syncing) {
        // Everything not in the backup is deleted from the vault too.
        const keep = new Set([...categories, ...items, ...photos].map((r) => r.id))
        const now = Date.now()
        const gone: Omit<OutboxEntry, 'key'>[] = []
        for (const [kind, table] of [['category', db.categories], ['item', db.items], ['photo', db.photos]] as const) {
          for (const id of (await table.toCollection().primaryKeys()) as string[]) {
            if (!keep.has(id)) gone.push({ kind, id, deleted: true, updatedAt: now })
          }
        }
        await trackChangesFor(gone)
      }
      await Promise.all([db.items.clear(), db.categories.clear(), db.photos.clear()])
      await db.categories.bulkPut(categories)
      await db.items.bulkPut(items)
      await db.photos.bulkPut(photos)
      await trackChangesFor(asEntries(false))
      return
    }
    const newer = async <T extends { id: string; updatedAt: number }>(
      table: typeof db.items | typeof db.categories,
      rows: T[],
    ) => {
      const existing = await table.bulkGet(rows.map((r) => r.id))
      return rows.filter((r, i) => !existing[i] || existing[i]!.updatedAt <= r.updatedAt)
    }
    const newCats = await newer(db.categories, categories)
    const newItems = await newer(db.items, items)
    const existingPhotos = await db.photos.bulkGet(photos.map((p) => p.id))
    const newPhotos = photos.filter((p, i) => !existingPhotos[i] || photoVersion(existingPhotos[i]!) < photoVersion(p))
    await db.categories.bulkPut(newCats)
    await db.items.bulkPut(newItems)
    await db.photos.bulkPut(newPhotos)
    categories = newCats
    items = newItems
    photos = newPhotos
    await trackChangesFor(asEntries(false))
  })
  return { items: b.items.length, categories: b.categories.length, photos: photos.length }
}

function csvCell(v: unknown): string {
  const s = v === undefined || v === null ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Flat CSV of all items, with one column per category attribute and custom attribute name. */
export async function exportCSV(): Promise<string> {
  const [items, categories] = await Promise.all([db.items.toArray(), db.categories.toArray()])
  const cats = new Map(categories.map((c) => [c.id, c]))
  const extra = new Set<string>()
  const str = (v: AttrValue | undefined) => (v === undefined ? undefined : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v))
  // One row per unit for items tracked per unit; one row per item otherwise.
  const rows = items.flatMap((it) => {
    const cat = it.categoryId ? cats.get(it.categoryId) : undefined
    const units: (Unit | undefined)[] = isSplit(it) ? it.units! : [undefined]
    return units.map((unit, i) => {
      const get = (key: string) => str(unit ? unitValue(it, unit, key) : sharedValue(it, key))
      const ext: Record<string, string | undefined> = {}
      // Photo values are internal ids; the CSV just notes that a photo exists.
      const val = (key: string, type?: string) => (type === 'photo' ? get(key) && 'photo' : get(key))
      for (const def of cat?.attributes ?? []) ext[def.name] = val(`a:${def.id}`, def.type)
      for (const c of it.customAttributes) ext[c.name] = val(`c:${c.name.trim()}`, c.type)
      Object.entries(ext).forEach(([k, v]) => v && extra.add(k))
      const core = ['serialNumber', 'upc', 'price', 'purchaseDate', 'location', 'condition'].map(get)
      return [it.name, unit ? unitLabel(unit, i) : undefined, cat?.name, ...core, unit ? 1 : it.quantity, get('notes'), ext] as const
    })
  })
  const base = ['Name', 'Unit', 'Category', 'Serial number', 'UPC', 'Price', 'Purchase date', 'Location', 'Condition', 'Quantity', 'Notes']
  const extraCols = [...extra].sort()
  const lines = [[...base, ...extraCols].map(csvCell).join(',')]
  for (const row of rows) {
    const ext = row[row.length - 1] as Record<string, string | undefined>
    lines.push([...row.slice(0, -1), ...extraCols.map((c) => ext[c])].map((v) => csvCell(v)).join(','))
  }
  return lines.join('\r\n')
}

export function download(filename: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
