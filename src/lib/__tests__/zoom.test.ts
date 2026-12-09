import { describe, expect, it } from 'vitest'
import { FIT, MAX_SCALE, clampView, pinch, swipeStep, zoomAt } from '../zoom'

const stage = { w: 400, h: 800 }
const image = { w: 400, h: 300 }

describe('zoom', () => {
  it('keeps the point under the finger fixed when zooming', () => {
    const at = { x: 100, y: -50 }
    const v = zoomAt(FIT, 2, at)
    expect(v).toEqual({ scale: 2, x: -100, y: 50 })
    // The content point that was at `at` (p = at at scale 1) is drawn at x + s * p.
    expect(v.x + v.scale * at.x).toBe(at.x)
    expect(v.y + v.scale * at.y).toBe(at.y)
  })

  it('caps the zoom', () => {
    expect(zoomAt(FIT, 50, { x: 0, y: 0 }).scale).toBe(MAX_SCALE)
    expect(zoomAt({ scale: 3, x: 10, y: 10 }, 0.1, { x: 0, y: 0 })).toEqual({ scale: 1, x: 0, y: 0 })
  })

  it('stops panning at the photo edges', () => {
    // At 2x the image is 800×600 in a 400×800 stage: 200px spare each side across, none down.
    expect(clampView({ scale: 2, x: 999, y: 999 }, image, stage)).toEqual({ scale: 2, x: 200, y: 0 })
    expect(clampView({ scale: 2, x: -999, y: -5 }, image, stage)).toEqual({ scale: 2, x: -200, y: 0 })
  })

  it('pinches about the midpoint and follows it', () => {
    const v = pinch(FIT, { x: 50, y: 0 }, { x: 70, y: 10 }, 2)
    expect(v.scale).toBe(2)
    // The content under the starting midpoint is now under the moved midpoint.
    expect(v.x + v.scale * 50).toBe(70)
    expect(v.y).toBe(10)
  })

  it('decides swipes by distance or flick speed', () => {
    expect(swipeStep(-150, 500, 400)).toBe(1)
    expect(swipeStep(150, 500, 400)).toBe(-1)
    expect(swipeStep(-60, 500, 400)).toBe(0)
    expect(swipeStep(-60, 80, 400)).toBe(1)
    expect(swipeStep(-10, 5, 400)).toBe(0)
  })
})
