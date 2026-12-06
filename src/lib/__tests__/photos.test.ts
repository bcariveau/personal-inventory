import { describe, expect, it } from 'vitest'
import { pickFeatured } from '../photos'

const p = (id: string, createdAt: number, extra: { attr?: boolean; unitId?: string } = {}) => ({ id, createdAt, ...extra })

describe('pickFeatured', () => {
  const photos = [p('receipt', 1, { attr: true }), p('unit', 2, { unitId: 'u1' }), p('later', 4), p('first', 3)]
  it('uses the photo the user featured, even a unit photo', () => {
    expect(pickFeatured(photos, 'unit')?.id).toBe('unit')
    expect(pickFeatured(photos, 'later')?.id).toBe('later')
  })
  it('defaults to the oldest shared photo, never a photo-field photo', () => {
    expect(pickFeatured(photos)?.id).toBe('first')
    expect(pickFeatured(photos, 'receipt')?.id).toBe('first')
    expect(pickFeatured(photos, 'deleted')?.id).toBe('first')
  })
  it('falls back to a unit photo, or nothing', () => {
    expect(pickFeatured([p('unit', 2, { unitId: 'u1' })])?.id).toBe('unit')
    expect(pickFeatured([p('receipt', 1, { attr: true })])).toBeUndefined()
  })
})
