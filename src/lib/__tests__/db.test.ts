import { beforeEach, describe, expect, it } from 'vitest'
import { db, deleteCategory, remapAttributes, type Category, type Item } from '../db'
import { exportBackup, exportCSV, importBackup } from '../backup'
import { extractSuggestions, isValidGtin } from '../ocr'

const cat = (id: string, attrs: [string, string][]): Category => ({
  id,
  name: id,
  attributes: attrs.map(([aid, name]) => ({ id: aid, name, type: 'text' })),
  createdAt: 0,
  updatedAt: 0,
})
const item = (p: Partial<Item>): Item => ({
  id: 'i1',
  name: 'Thing',
  quantity: 1,
  attributes: {},
  customAttributes: [],
  createdAt: 0,
  updatedAt: 1,
  ...p,
})

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.categories.clear(), db.photos.clear()])
})

describe('remapAttributes', () => {
  it('maps same-named attributes and moves the rest to custom', () => {
    const tv = cat('tv', [['a', 'Brand'], ['b', 'Screen size']])
    const cam = cat('cam', [['x', 'brand']])
    const r = remapAttributes({ attributes: { a: 'Sony', b: '55"' }, customAttributes: [] }, tv, cam)
    expect(r.attributes).toEqual({ x: 'Sony' })
    expect(r.customAttributes).toEqual([{ name: 'Screen size', value: '55"' }])
  })
})

describe('deleteCategory', () => {
  it('keeps item values as custom attributes', async () => {
    await db.categories.put(cat('tv', [['a', 'Brand']]))
    await db.items.put(item({ categoryId: 'tv', attributes: { a: 'LG' } }))
    await deleteCategory('tv')
    const it = await db.items.get('i1')
    expect(it?.categoryId).toBeUndefined()
    expect(it?.customAttributes).toEqual([{ name: 'Brand', value: 'LG' }])
  })
})

describe('backup', () => {
  it('round-trips through export/import replace', async () => {
    await db.categories.put(cat('tv', [['a', 'Brand']]))
    await db.items.put(item({ categoryId: 'tv', attributes: { a: 'LG' }, price: 499 }))
    await db.photos.put({ id: 'p1', itemId: 'i1', blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }), createdAt: 0 })
    const backup = JSON.parse(JSON.stringify(await exportBackup()))
    await importBackup(backup, 'replace')
    expect(await db.items.get('i1')).toMatchObject({ price: 499, attributes: { a: 'LG' } })
    const photo = await db.photos.get('p1')
    expect(new Uint8Array(await photo!.blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('merge keeps the newer local copy', async () => {
    await db.items.put(item({ name: 'Local', updatedAt: 10 }))
    await importBackup({ format: 'personal-inventory-backup', version: 1, categories: [], items: [item({ name: 'Old', updatedAt: 5 })], photos: [] }, 'merge')
    expect((await db.items.get('i1'))?.name).toBe('Local')
  })

  it('rejects unknown files', async () => {
    await expect(importBackup({ foo: 1 }, 'merge')).rejects.toThrow()
  })

  it('exports CSV with escaped values and attribute columns', async () => {
    await db.categories.put(cat('tv', [['a', 'Brand']]))
    await db.items.put(item({ name: 'TV, "big"', categoryId: 'tv', attributes: { a: 'LG' }, customAttributes: [{ name: 'Color', value: 'Black' }] }))
    const [header, row] = (await exportCSV()).split('\r\n')
    expect(header.endsWith('Brand,Color')).toBe(true)
    expect(row.startsWith('"TV, ""big""",,tv')).toBe(true)
  })

  it('writes one row per unit for items tracked per unit', async () => {
    await db.items.put(
      item({
        name: 'Phone',
        quantity: 2,
        price: 300,
        customAttributes: [{ name: 'IMEI', value: '' }],
        perUnit: ['c:IMEI', 'location'],
        units: [
          { id: 'u1', label: 'Mine', values: { 'c:IMEI': '111', location: 'Desk' } },
          { id: 'u2', values: { 'c:IMEI': '222' } },
        ],
      }),
    )
    const [header, a, b, extra] = (await exportCSV()).split('\r\n')
    expect(header).toBe('Name,Unit,Category,Serial number,UPC,Price,Purchase date,Location,Condition,Quantity,Notes,IMEI')
    expect(a).toBe('Phone,Mine,,,,300,,Desk,,1,,111')
    expect(b).toBe('Phone,#2,,,,300,,,,1,,222')
    expect(extra).toBeUndefined()
  })
})

describe('ocr suggestions', () => {
  it('tolerates common S/N misreads but ignores ordinary words', () => {
    for (const l of ['SIN: 4012345ABC', 'S N: 4012345ABC', 'Serial No. 4012345ABC', 'SERIAL NUMBER 4012345ABC']) {
      expect(extractSuggestions([l])).toContainEqual({ field: 'serialNumber', label: 'Serial number', value: '4012345ABC' })
    }
    expect(extractSuggestions(['SINGLE ROOM BASIN 4000W'])).toEqual([])
  })
  it('validates GTIN check digits', () => {
    expect(isValidGtin('036000291452')).toBe(true)
    expect(isValidGtin('036000291453')).toBe(false)
  })
  it('extracts serial, model and UPC from label text', () => {
    const s = extractSuggestions(['MODEL NO: KDL-55W800', 'S/N: 4012345ABC', '0 36000 29145 2', 'Price $129.99'])
    expect(s).toEqual(
      expect.arrayContaining([
        { field: 'model', label: 'Model', value: 'KDL-55W800' },
        { field: 'serialNumber', label: 'Serial number', value: '4012345ABC' },
        { field: 'upc', label: 'UPC', value: '036000291452' },
        { field: 'price', label: 'Price', value: '129.99' },
      ]),
    )
  })
})
