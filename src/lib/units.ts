import type { AttrType, AttrValue, AttributeDef, Category, Condition, Item, Unit } from './db'

/**
 * Per-unit tracking.
 *
 * An item can mark some of its details as "per unit" (`item.perUnit`). It then has one Unit per
 * item in the quantity, and every unit holds its own value for each per-unit detail. Everything
 * else stays shared on the item.
 *
 * Field keys:
 *   core detail      → its Item property name, e.g. 'serialNumber', 'price'
 *   category detail  → 'a:<AttributeDef.id>'
 *   custom attribute → 'c:<attribute name>'
 *   photos           → 'photos' (no value: photos carry a unitId instead)
 */

export const CORE_FIELDS = [
  { key: 'serialNumber', label: 'Serial number' },
  { key: 'condition', label: 'Condition' },
  { key: 'location', label: 'Location' },
  { key: 'price', label: 'Price' },
  { key: 'purchaseDate', label: 'Purchase date' },
  { key: 'upc', label: 'UPC / barcode' },
  { key: 'notes', label: 'Notes' },
] as const
export type CoreKey = (typeof CORE_FIELDS)[number]['key']
const CORE_KEYS = new Set<string>(CORE_FIELDS.map((f) => f.key))

export interface FieldInfo {
  key: string
  label: string
  kind: 'core' | 'attr' | 'custom'
  def?: AttributeDef
  /** Our guess: this detail is usually different for every unit (e.g. a serial number). */
  likelyUnique: boolean
}

const UNIQUE_RE = /serial|s\/n|\bsn\b|imei|\bmac\b|\bvin\b|asset|\btag\b|licen[cs]e|registration|engrav|\bid\b|identifier|frame number/i
export const isLikelyUnique = (label: string) => UNIQUE_RE.test(label)

export const PHOTOS_KEY = 'photos'

/** A custom attribute's name and type, as edited in the form. */
export interface CustomDef {
  name: string
  type: AttrType
}

/** The AttributeDef-like description of a custom attribute, so it renders like a category one. */
export const customDef = (c: CustomDef): AttributeDef => ({ id: customKey(c.name), name: c.name.trim(), type: c.type })

/** Type a category attribute becomes when it turns into a custom attribute. */
const asCustomType = (t: AttrType): AttrType => (t === 'select' || t === 'boolean' ? 'text' : t)

export const attrKey = (defId: string) => `a:${defId}`
export const customKey = (name: string) => `c:${name.trim()}`

/** Every detail that can be tracked per unit, likely-unique ones first. */
export function splittableFields(category: Category | undefined, customs: CustomDef[]): FieldInfo[] {
  const fields: FieldInfo[] = [
    ...CORE_FIELDS.map((f) => ({ key: f.key, label: f.label, kind: 'core' as const, likelyUnique: f.key === 'serialNumber' })),
    { key: PHOTOS_KEY, label: 'Photos', kind: 'core', likelyUnique: false },
    ...(category?.attributes ?? []).map((d) => ({ key: attrKey(d.id), label: d.name, kind: 'attr' as const, def: d, likelyUnique: isLikelyUnique(d.name) })),
    ...customs
      .filter((c) => c.name.trim())
      .map((c) => ({ key: customKey(c.name), label: c.name.trim(), kind: 'custom' as const, def: customDef(c), likelyUnique: isLikelyUnique(c.name) })),
  ]
  return [...fields.filter((f) => f.likelyUnique), ...fields.filter((f) => !f.likelyUnique)]
}

export const isSplit = (item: Pick<Item, 'perUnit' | 'units'>) => (item.perUnit?.length ?? 0) > 0 && (item.units?.length ?? 0) > 0

export const unitLabel = (unit: Unit, index: number) => unit.label?.trim() || `#${index + 1}`

const empty = (v: unknown) => v === undefined || v === null || v === ''

/** The item-level (shared) value for a field key. */
export function sharedValue(item: Item, key: string): AttrValue | undefined {
  if (CORE_KEYS.has(key)) return item[key as CoreKey] as AttrValue | undefined
  if (key.startsWith('a:')) return item.attributes[key.slice(2)]
  if (key.startsWith('c:')) return item.customAttributes.find((c) => c.name.trim() === key.slice(2))?.value || undefined
  return undefined
}

/** The value a given unit has for a field: its own if the field is per unit, else the shared one. */
export function unitValue(item: Item, unit: Unit, key: string): AttrValue | undefined {
  return item.perUnit?.includes(key) ? unit.values[key] : sharedValue(item, key)
}

/** Total value of an item: the sum of unit prices when price is per unit, else price × quantity. */
export function itemTotalValue(item: Item): number | undefined {
  if (isSplit(item) && item.perUnit!.includes('price')) {
    const prices = item.units!.map((u) => u.values.price).filter((p): p is number => typeof p === 'number')
    return prices.length ? prices.reduce((a, b) => a + b, 0) : undefined
  }
  return item.price === undefined ? undefined : item.price * (item.quantity || 1)
}

/** All locations an item is in (several when location is tracked per unit). */
export function itemLocations(item: Item): string[] {
  if (isSplit(item) && item.perUnit!.includes('location')) {
    return [...new Set(item.units!.map((u) => u.values.location).filter((l): l is string => typeof l === 'string' && l !== ''))]
  }
  return item.location ? [item.location] : []
}

/** Text used for search: every unit's label and values. */
export function unitSearchText(item: Item): string {
  if (!isSplit(item)) return ''
  return item.units!.flatMap((u) => [u.label, ...Object.values(u.values)]).filter((v) => !empty(v)).join(' ')
}

// ---------- editable model ----------
// The item form and category changes work on this flat model: every detail (core, category or
// custom) lives in one `shared` map, so splitting, merging and remapping are the same for all.

export interface FieldModel {
  shared: Record<string, AttrValue>
  /** Custom attributes, in order. Their key is customKey(name). */
  customs: CustomDef[]
  perUnit: string[]
  units: Unit[]
}

export function toModel(item: Item): FieldModel {
  const shared: Record<string, AttrValue> = {}
  for (const { key } of CORE_FIELDS) {
    const v = item[key as CoreKey]
    if (!empty(v)) shared[key] = v as AttrValue
  }
  for (const [id, v] of Object.entries(item.attributes)) if (!empty(v)) shared[attrKey(id)] = v
  for (const c of item.customAttributes) if (c.value) shared[customKey(c.name)] = c.value
  return {
    shared,
    customs: item.customAttributes.map((c) => ({ name: c.name, type: c.type ?? 'text' })),
    perUnit: [...(item.perUnit ?? [])],
    units: (item.units ?? []).map((u) => ({ ...u, values: { ...u.values } })),
  }
}

/** Converts raw form input (strings) to stored values: numbers for price/number details; trims text. */
export function normalizeValue(key: string, v: AttrValue | undefined, def?: AttributeDef): AttrValue | undefined {
  if (empty(v)) return undefined
  if (typeof v === 'boolean') return v
  if (key === 'price' || def?.type === 'number' || def?.type === 'currency') {
    const n = typeof v === 'number' ? v : Number(String(v).trim())
    return Number.isNaN(n) ? undefined : n
  }
  const s = String(v).trim()
  return s === '' ? undefined : s
}

export type ModelFields = Pick<
  Item,
  'serialNumber' | 'upc' | 'price' | 'purchaseDate' | 'location' | 'condition' | 'notes' | 'attributes' | 'customAttributes' | 'perUnit' | 'units'
>

/** Builds the stored item fields from the model, dropping details that no longer exist. */
export function fromModel(m: FieldModel, category: Category | undefined): ModelFields & { quantity?: number } {
  const defs = new Map((category?.attributes ?? []).map((d) => [d.id, d]))
  const customs = new Map<string, AttributeDef>()
  for (const c of m.customs) if (c.name.trim() && !customs.has(c.name.trim())) customs.set(c.name.trim(), customDef(c))
  const valid = (key: string) =>
    CORE_KEYS.has(key) || key === PHOTOS_KEY || (key.startsWith('a:') && defs.has(key.slice(2))) || (key.startsWith('c:') && customs.has(key.slice(2)))
  const defOf = (key: string) => (key.startsWith('a:') ? defs.get(key.slice(2)) : key.startsWith('c:') ? customs.get(key.slice(2)) : undefined)
  const perUnit = m.units.length ? m.perUnit.filter(valid) : []
  const split = new Set(perUnit)
  const shared = (key: string) => (split.has(key) ? undefined : normalizeValue(key, m.shared[key], defOf(key)))

  const attributes: Record<string, AttrValue> = {}
  for (const id of defs.keys()) {
    const v = shared(attrKey(id))
    if (v !== undefined) attributes[id] = v
  }
  const out: ModelFields & { quantity?: number } = {
    serialNumber: shared('serialNumber') as string | undefined,
    upc: shared('upc') as string | undefined,
    price: shared('price') as number | undefined,
    purchaseDate: shared('purchaseDate') as string | undefined,
    location: shared('location') as string | undefined,
    condition: shared('condition') as Condition | undefined,
    notes: shared('notes') as string | undefined,
    attributes,
    customAttributes: [...customs.values()].map(({ name, type }) => ({
      name,
      value: split.has(customKey(name)) ? '' : String(shared(customKey(name)) ?? ''),
      ...(type !== 'text' ? { type } : {}),
    })),
    perUnit: undefined,
    units: undefined,
  }
  if (perUnit.length) {
    out.perUnit = perUnit
    out.units = m.units.map((u) => {
      const values: Record<string, AttrValue> = {}
      for (const key of perUnit) {
        const v = normalizeValue(key, u.values[key], defOf(key))
        if (v !== undefined) values[key] = v
      }
      const label = u.label?.trim()
      return label ? { id: u.id, label, values } : { id: u.id, values }
    })
    out.quantity = out.units.length
  }
  return out
}

const newUnitId = () => crypto.randomUUID()

/** Makes `key` a per-unit detail, creating `quantity` units if the item had none. */
export function splitField(m: FieldModel, key: string, quantity: number, likelyUnique: boolean): FieldModel {
  if (m.perUnit.includes(key)) return m
  const units = m.units.length ? m.units.map((u) => ({ ...u, values: { ...u.values } })) : Array.from({ length: Math.max(1, quantity) }, () => ({ id: newUnitId(), values: {} as Record<string, AttrValue> }))
  const v = m.shared[key]
  if (!empty(v)) {
    // A serial number belongs to one unit; something like a price likely applies to all of them.
    if (likelyUnique) units[0].values[key] = v
    else units.forEach((u) => (u.values[key] = v))
  }
  const shared = { ...m.shared }
  delete shared[key]
  return { ...m, shared, perUnit: [...m.perUnit, key], units }
}

/** Distinct non-empty values units have for `key`. More than one means merging loses data. */
export function distinctUnitValues(m: FieldModel, key: string): AttrValue[] {
  return [...new Set(m.units.map((u) => u.values[key]).filter((v) => !empty(v)))] as AttrValue[]
}

/** Makes `key` shared again, keeping the first unit's (non-empty) value. Removes units when nothing is per unit. */
export function unsplitField(m: FieldModel, key: string): FieldModel {
  if (!m.perUnit.includes(key)) return m
  const keep = m.units.map((u) => u.values[key]).find((v) => !empty(v))
  const shared = { ...m.shared }
  if (keep !== undefined) shared[key] = keep
  const perUnit = m.perUnit.filter((k) => k !== key)
  const units = perUnit.length
    ? m.units.map((u) => {
        const values = { ...u.values }
        delete values[key]
        return { ...u, values }
      })
    : []
  return { ...m, shared, perUnit, units }
}

export const unitIsEmpty = (u: Unit) => !u.label?.trim() && Object.values(u.values).every(empty)

export function addUnits(m: FieldModel, n: number): { model: FieldModel; added: string[] } {
  const added = Array.from({ length: n }, () => newUnitId())
  return { model: { ...m, units: [...m.units, ...added.map((id) => ({ id, values: {} }))] }, added }
}

/**
 * Changes the unit count to `quantity`. Adds blank units, or removes trailing *empty* units.
 * Returns null if that would delete a unit that has details (the user removes those one by one).
 */
export function resizeUnits(m: FieldModel, quantity: number): { model: FieldModel; added: string[] } | null {
  const q = Math.max(1, Math.floor(quantity))
  if (q > m.units.length) return addUnits(m, q - m.units.length)
  const removing = m.units.slice(q)
  if (removing.some((u) => !unitIsEmpty(u))) return null
  return { model: { ...m, units: m.units.slice(0, q) }, added: [] }
}

export function removeUnit(m: FieldModel, unitId: string): FieldModel {
  return { ...m, units: m.units.filter((u) => u.id !== unitId) }
}

const renameKey = (m: FieldModel, from: string, to: string): FieldModel => {
  const shared = { ...m.shared }
  if (from in shared) {
    shared[to] = shared[from]
    delete shared[from]
  }
  return {
    ...m,
    shared,
    perUnit: m.perUnit.map((k) => (k === from ? to : k)),
    units: m.units.map((u) => {
      if (!(from in u.values)) return u
      const values = { ...u.values, [to]: u.values[from] }
      delete values[from]
      return { ...u, values }
    }),
  }
}

/** Renames a custom attribute, carrying its shared and per-unit values along. */
export function renameCustom(m: FieldModel, index: number, name: string): FieldModel {
  const old = m.customs[index]
  const next = renameKey(m, customKey(old.name), customKey(name))
  return { ...next, customs: m.customs.map((c, i) => (i === index ? { ...c, name } : c)) }
}

/** Changes a custom attribute's type. Switching to or from a photo clears its values (they don't convert). */
export function setCustomType(m: FieldModel, index: number, type: AttrType): FieldModel {
  const old = m.customs[index]
  const customs = m.customs.map((c, i) => (i === index ? { ...c, type } : c))
  if ((old.type === 'photo') === (type === 'photo')) return { ...m, customs }
  const key = customKey(old.name)
  const shared = { ...m.shared }
  delete shared[key]
  return {
    ...m,
    customs,
    shared,
    units: m.units.map((u) => {
      const values = { ...u.values }
      delete values[key]
      return { ...u, values }
    }),
  }
}

export function removeCustom(m: FieldModel, index: number): FieldModel {
  const key = customKey(m.customs[index].name)
  const shared = { ...m.shared }
  delete shared[key]
  const perUnit = m.perUnit.filter((k) => k !== key)
  return {
    shared,
    customs: m.customs.filter((_, i) => i !== index),
    perUnit,
    units: perUnit.length
      ? m.units.map((u) => {
          const values = { ...u.values }
          delete values[key]
          return { ...u, values }
        })
      : [],
  }
}

/**
 * Moves category details when an item changes category (or its category is deleted).
 * Details with the same name in the new category carry over; the rest become custom attributes,
 * keeping their shared and per-unit values. Nothing is lost.
 */
export function remapCategory(m: FieldModel, from: Category | undefined, to: Category | undefined): FieldModel {
  if (from?.id === to?.id) return m
  const byName = new Map((to?.attributes ?? []).map((d) => [d.name.trim().toLowerCase(), d]))
  let out = m
  for (const def of from?.attributes ?? []) {
    const key = attrKey(def.id)
    const used = key in out.shared || out.perUnit.includes(key)
    if (!used) continue
    const target = byName.get(def.name.trim().toLowerCase())
    if (target) {
      out = renameKey(out, key, attrKey(target.id))
    } else {
      let name = def.name.trim()
      while (out.customs.some((c) => c.name.trim() === name)) name += ' (old)'
      out = renameKey(out, key, customKey(name))
      out = { ...out, customs: [...out.customs, { name, type: asCustomType(def.type) }] }
      // Booleans become text, like other custom attribute values.
      if (typeof out.shared[customKey(name)] === 'boolean') out.shared[customKey(name)] = out.shared[customKey(name)] ? 'Yes' : 'No'
      out.units.forEach((u) => {
        if (typeof u.values[customKey(name)] === 'boolean') u.values[customKey(name)] = u.values[customKey(name)] ? 'Yes' : 'No'
      })
    }
  }
  return out
}

/** For duplicating an item: same structure, fresh unit ids, likely-unique values cleared. */
export function cloneForCopy(m: FieldModel, fields: FieldInfo[]): FieldModel {
  // Photo values point at the original item's photos, which aren't copied.
  const unique = new Set(fields.filter((f) => f.likelyUnique || f.def?.type === 'photo').map((f) => f.key))
  const shared = { ...m.shared }
  delete shared.serialNumber
  for (const k of unique) delete shared[k]
  return {
    ...m,
    shared,
    units: m.units.map((u) => {
      const values = { ...u.values }
      for (const k of unique) delete values[k]
      return { id: newUnitId(), values }
    }),
  }
}



/** Label for a field key, given the item's category. */
export function fieldLabel(key: string, category: Category | undefined): string {
  const core = CORE_FIELDS.find((f) => f.key === key)
  if (core) return core.label
  if (key === PHOTOS_KEY) return 'Photos'
  if (key.startsWith('a:')) return category?.attributes.find((d) => d.id === key.slice(2))?.name ?? 'Detail'
  return key.slice(2)
}

/** Per-unit detail keys in a stable display order (as the user ticked them). */
export function perUnitColumns(item: Item, category: Category | undefined): { key: string; label: string; def?: AttributeDef }[] {
  if (!isSplit(item)) return []
  return item.perUnit!.map((key) => ({
    key,
    label: fieldLabel(key, category),
    def: fieldDef(item, category, key),
  }))
}

/** The attribute definition (type) behind a category or custom detail key. */
export function fieldDef(item: Pick<Item, 'customAttributes'>, category: Category | undefined, key: string): AttributeDef | undefined {
  if (key.startsWith('a:')) return category?.attributes.find((d) => d.id === key.slice(2))
  if (key.startsWith('c:')) {
    const c = item.customAttributes.find((x) => x.name.trim() === key.slice(2))
    return c && customDef({ name: c.name, type: c.type ?? 'text' })
  }
  return undefined
}
