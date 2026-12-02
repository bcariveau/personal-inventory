import Dexie, { type EntityTable } from 'dexie'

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
export const db = new Dexie('personal-inventory') as Dexie & {
  items: EntityTable<Item, 'id'>
  categories: EntityTable<Category, 'id'>
  photos: EntityTable<Photo, 'id'>
}

db.version(1).stores({
  items: 'id, name, categoryId, location, upc, serialNumber, updatedAt',
  categories: 'id, name',
  photos: 'id, itemId, createdAt',
})

export const newId = () => crypto.randomUUID()

export async function deleteItem(id: string) {
  await db.transaction('rw', db.items, db.photos, async () => {
    await db.photos.where('itemId').equals(id).delete()
    await db.items.delete(id)
  })
}

/** Deletes a category. Items keep their data: category values move to custom attributes. */
export async function deleteCategory(id: string) {
  await db.transaction('rw', db.items, db.categories, async () => {
    const cat = await db.categories.get(id)
    if (!cat) return
    const items = await db.items.where('categoryId').equals(id).toArray()
    for (const item of items) {
      const moved = remapAttributes(item, cat, undefined)
      await db.items.put({ ...item, ...moved, categoryId: undefined, updatedAt: Date.now() })
    }
    await db.categories.delete(id)
  })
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
