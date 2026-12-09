/**
 * Pan and zoom for the full-screen photo viewer.
 * The image is fitted and centred in the stage, then drawn with `translate(x, y) scale(scale)` about its centre,
 * so a point p (relative to the stage centre, in fitted-image pixels) appears at x + scale * p.
 */
export interface View {
  scale: number
  x: number
  y: number
}
export interface Size {
  w: number
  h: number
}

export const MIN_SCALE = 1
export const MAX_SCALE = 6
export const TAP_ZOOM = 2.5
export const FIT: View = { scale: 1, x: 0, y: 0 }

/** Keep the image covering as much of the stage as it can: no panning past its edges. */
export function clampView(v: View, image: Size, stage: Size): View {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale))
  const maxX = Math.max(0, (image.w * scale - stage.w) / 2)
  const maxY = Math.max(0, (image.h * scale - stage.h) / 2)
  // `+ 0` turns -0 into 0.
  return { scale, x: Math.min(maxX, Math.max(-maxX, v.x)) + 0, y: Math.min(maxY, Math.max(-maxY, v.y)) + 0 }
}

/** Zoom to `scale`, keeping the content under `at` (relative to the stage centre) where it is. */
export function zoomAt(v: View, scale: number, at: { x: number; y: number }): View {
  const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
  if (s === MIN_SCALE) return FIT
  const k = s / v.scale
  return { scale: s, x: at.x - (at.x - v.x) * k, y: at.y - (at.y - v.y) * k }
}

/**
 * A two-finger gesture: the content that was under `from` (midpoint at the start, relative to the stage centre)
 * follows the fingers to `to`, scaled by how far they spread.
 */
export function pinch(start: View, from: { x: number; y: number }, to: { x: number; y: number }, spread: number): View {
  const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE * 0.8, start.scale * spread))
  const k = s / start.scale
  return { scale: s, x: to.x - (from.x - start.x) * k, y: to.y - (from.y - start.y) * k }
}

/** Where a horizontal swipe should land: -1 previous, 1 next, 0 stay. */
export function swipeStep(dx: number, ms: number, width: number): -1 | 0 | 1 {
  const fast = Math.abs(dx) > 30 && Math.abs(dx) / Math.max(ms, 1) > 0.4
  if (!fast && Math.abs(dx) < width * 0.25) return 0
  return dx < 0 ? 1 : -1
}
