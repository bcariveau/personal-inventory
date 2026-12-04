import { beforeEach, describe, expect, it } from 'vitest'
import { db, deleteCategory, saveCategory, saveItem, type Category, type Item } from '../db'
import {
  attrKey,
  cloneForCopy,
  customKey,
  distinctUnitValues,
  fromModel,
  itemLocations,
  itemTotalValue,
  remapCategory,
  renameCustom,
  resizeUnits,
  splitField,
  splittableFields,
  setCustomType,
  PHOTOS_KEY,
  toModel,
  unitSearchText,
  unsplitField,
} from '../units'

const cat = (id: string, attrs: [string, string, ('text' | 'number' | 'boolean')?][]): Category => ({
  id,
  name: id,
  attributes: attrs.map(([aid, name, type]) => ({ id: aid, name, type: type ?? 'text' })),
  createdAt: 0,
  updatedAt: 0,
})
const item = (p: Partial<Item>): Item => ({
  id: 'i1',
  name: 'Drill battery',
  quantity: 1,
  attributes: {},
  customAttributes: [],
  createdAt: 0,
  updatedAt: 1,
  ...p,
})

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.categories.clear()])
})

describe('splittableFields', () => {
  it('suggests serial-like details first', () => {
    const c = cat('c', [['a1', 'Color'], ['a2', 'IMEI']])
    const fields = splittableFields(c, [{ name: 'Asset tag', type: 'text' }, { name: 'Warranty', type: 'text' }])
    const unique = fields.filter((f) => f.likelyUnique).map((f) => f.key)
    expect(unique).toEqual(['serialNumber', 'a:a2', 'c:Asset tag'])
    expect(fields.slice(0, 3).map((f) => f.key)).toEqual(unique)
    expect(fields.find((f) => f.key === 'price')?.likelyUnique).toBe(false)
  })
})

describe('split and merge', () => {
  it('splitting creates one unit per quantity; unique values go to unit 1, shared ones are copied', () => {
    let m = toModel(item({ quantity: 3, serialNumber: 'SN1', price: 50 }))
    m = splitField(m, 'serialNumber', 3, true)
    expect(m.units).toHaveLength(3)
    expect(m.units.map((u) => u.values.serialNumber)).toEqual(['SN1', undefined, undefined])
    m = splitField(m, 'price', 3, false)
    expect(m.units).toHaveLength(3) // same units, not new ones
    expect(m.units.map((u) => u.values.price)).toEqual([50, 50, 50])

    m.units[1].values.price = 45
    const out = fromModel(m, undefined)
    expect(out.quantity).toBe(3)
    expect(out.serialNumber).toBeUndefined()
    expect(out.price).toBeUndefined()
    expect(out.perUnit).toEqual(['serialNumber', 'price'])
    expect(itemTotalValue({ ...item({}), ...out } as Item)).toBe(145)
  })

  it('merging keeps the first value and dissolves units when nothing is per unit', () => {
    let m = splitField(toModel(item({ quantity: 2, location: 'Garage' })), 'location', 2, false)
    m.units[1].values.location = 'Shed'
    expect(distinctUnitValues(m, 'location')).toEqual(['Garage', 'Shed'])
    m = unsplitField(m, 'location')
    expect(m.shared.location).toBe('Garage')
    expect(m.units).toEqual([])
    const out = fromModel(m, undefined)
    expect(out.perUnit).toBeUndefined()
    expect(out.units).toBeUndefined()
    expect(out.quantity).toBeUndefined() // caller keeps the existing quantity
    expect(out.location).toBe('Garage')
  })

  it('adds units later and only removes empty ones when shrinking', () => {
    let m = splitField(toModel(item({ quantity: 2 })), 'serialNumber', 2, true)
    m.units[0].values.serialNumber = 'A'
    const grown = resizeUnits(m, 4)!
    expect(grown.model.units).toHaveLength(4)
    expect(grown.added).toHaveLength(2)
    m = grown.model
    expect(resizeUnits(m, 1)!.model.units).toHaveLength(1) // trailing units are blank
    m.units[3].values.serialNumber = 'D'
    expect(resizeUnits(m, 2)).toBeNull() // unit 4 has a serial
    expect(resizeUnits(m, 4)!.model.units).toHaveLength(4)
  })

  it('normalizes numbers and drops values for removed details', () => {
    const c = cat('c', [['n', 'Capacity', 'number']])
    let m = toModel(item({ quantity: 2, categoryId: 'c', customAttributes: [{ name: 'Tag', value: 'x' }] }))
    m = splitField(m, attrKey('n'), 2, false)
    m = splitField(m, customKey('Tag'), 2, true)
    m.units[0].values[attrKey('n')] = '5' as unknown as number
    m.units[1].values.price = '12.5'
    m.customs = [] // custom attribute removed in the form
    const out = fromModel({ ...m, perUnit: [...m.perUnit, 'price'] }, c)
    expect(out.perUnit).toEqual(['a:n', 'price'])
    expect(out.units![0].values).toEqual({ 'a:n': 5 })
    expect(out.units![1].values).toEqual({ price: 12.5 })
    expect(out.customAttributes).toEqual([])
  })

  it('renaming a custom attribute carries per-unit values', () => {
    let m = toModel(item({ quantity: 2, customAttributes: [{ name: 'Tag', value: '' }] }))
    m = splitField(m, customKey('Tag'), 2, true)
    m.units[1].values[customKey('Tag')] = 'T2'
    m = renameCustom(m, 0, 'Asset tag')
    expect(m.perUnit).toEqual(['c:Asset tag'])
    expect(m.units[1].values).toEqual({ 'c:Asset tag': 'T2' })
  })
})

describe('category changes', () => {
  it('maps per-unit category details by name, else to custom attributes', () => {
    const from = cat('a', [['x', 'IMEI'], ['y', 'Color'], ['z', 'Unlocked', 'boolean']])
    const to = cat('b', [['q', 'imei']])
    let m = toModel(item({ quantity: 2, categoryId: 'a', attributes: { y: 'Red' } }))
    m = splitField(m, attrKey('x'), 2, true)
    m = splitField(m, attrKey('z'), 2, false)
    m.units[0].values[attrKey('x')] = '111'
    m.units[1].values[attrKey('x')] = '222'
    m.units[0].values[attrKey('z')] = true
    m = remapCategory(m, from, to)
    expect(m.perUnit).toEqual(['a:q', 'c:Unlocked'])
    expect(m.units.map((u) => u.values['a:q'])).toEqual(['111', '222'])
    expect(m.units[0].values['c:Unlocked']).toBe('Yes')
    expect(m.shared['c:Color']).toBe('Red')
    const out = fromModel(m, to)
    expect(out.customAttributes).toEqual([
      { name: 'Color', value: 'Red' },
      { name: 'Unlocked', value: '' },
    ])
  })

  it('deleting a category keeps per-unit values as custom attributes', async () => {
    const c = cat('phones', [['imei', 'IMEI']])
    await saveCategory(c)
    await saveItem(
      item({
        categoryId: 'phones',
        quantity: 2,
        perUnit: ['a:imei'],
        units: [
          { id: 'u1', values: { 'a:imei': '111' } },
          { id: 'u2', values: { 'a:imei': '222' } },
        ],
      }),
    )
    await deleteCategory('phones')
    const saved = (await db.items.get('i1'))!
    expect(saved.categoryId).toBeUndefined()
    expect(saved.perUnit).toEqual(['c:IMEI'])
    expect(saved.units!.map((u) => u.values['c:IMEI'])).toEqual(['111', '222'])
    expect(saved.customAttributes).toEqual([{ name: 'IMEI', value: '' }])
    expect(saved.quantity).toBe(2)
  })
})

describe('derived values', () => {
  const split = item({
    quantity: 2,
    price: 10,
    perUnit: ['location', 'serialNumber'],
    units: [
      { id: 'u1', label: 'Spare', values: { location: 'Garage', serialNumber: 'S1' } },
      { id: 'u2', values: { location: 'Shed' } },
    ],
  })
  it('totals, locations and search text', () => {
    expect(itemTotalValue(split)).toBe(20)
    expect(itemLocations(split)).toEqual(['Garage', 'Shed'])
    expect(unitSearchText(split)).toContain('S1')
    expect(unitSearchText(split)).toContain('Spare')
  })
  it('duplicates get new unit ids and no serial numbers', () => {
    const m = toModel(split)
    const fields = splittableFields(undefined, [])
    const copy = cloneForCopy(m, fields)
    expect(copy.units.map((u) => u.id)).not.toContain('u1')
    expect(copy.units.map((u) => u.values)).toEqual([{ location: 'Garage' }, { location: 'Shed' }])
  })
})

describe('attribute types', () => {
  it('custom attributes keep their type, and money is stored as a number per unit', () => {
    let m = toModel(item({ quantity: 2, customAttributes: [{ name: 'Insured for', value: '250', type: 'currency' }] }))
    expect(m.customs).toEqual([{ name: 'Insured for', type: 'currency' }])
    m = splitField(m, customKey('Insured for'), 2, false)
    m.units[1].values[customKey('Insured for')] = '300.5'
    const out = fromModel(m, undefined)
    expect(out.customAttributes).toEqual([{ name: 'Insured for', value: '', type: 'currency' }])
    expect(out.units!.map((u) => u.values['c:Insured for'])).toEqual([250, 300.5])
  })

  it('switching a custom attribute to or from a photo clears its values', () => {
    let m = toModel(item({ customAttributes: [{ name: 'Receipt', value: 'paper' }] }))
    m = setCustomType(m, 0, 'ocr')
    expect(m.shared['c:Receipt']).toBe('paper') // text-like types keep the value
    m = setCustomType(m, 0, 'photo')
    expect(m.shared['c:Receipt']).toBeUndefined()
    expect(m.customs[0].type).toBe('photo')
  })

  it('a category photo attribute keeps its type when it becomes a custom attribute', () => {
    const from = cat('a', [['r', 'Receipt']])
    from.attributes[0].type = 'photo'
    const m = remapCategory(toModel(item({ categoryId: 'a', attributes: { r: 'photo-id' } })), from, undefined)
    expect(m.customs).toEqual([{ name: 'Receipt', type: 'photo' }])
    expect(fromModel(m, undefined).customAttributes).toEqual([{ name: 'Receipt', value: 'photo-id', type: 'photo' }])
  })

  it('duplicates drop photo values, which point at the original item\'s photos', () => {
    const m = toModel(item({ customAttributes: [{ name: 'Receipt', value: 'photo-id', type: 'photo' }, { name: 'Color', value: 'Red' }] }))
    const copy = cloneForCopy(m, splittableFields(undefined, m.customs))
    expect(copy.shared).toEqual({ 'c:Color': 'Red' })
  })

  it('photos can be tracked per unit', () => {
    const fields = splittableFields(undefined, [])
    expect(fields.map((f) => f.key)).toContain(PHOTOS_KEY)
    const m = splitField(toModel(item({ quantity: 3 })), PHOTOS_KEY, 3, false)
    const out = fromModel(m, undefined)
    expect(out.perUnit).toEqual([PHOTOS_KEY])
    expect(out.quantity).toBe(3)
  })
})
