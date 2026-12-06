import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'

interface Props {
  image: Blob
  title?: string
  saveLabel?: string
  onSave: (edited: Blob) => void
  onClose: () => void
}

/** Crop rectangle as fractions (0–1) of the rotated image. */
interface Rect {
  x: number
  y: number
  w: number
  h: number
}

const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 }
const MIN = 0.05
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
type Handle = 'move' | 'nw' | 'ne' | 'sw' | 'se'

/**
 * Rotates (in quarter turns plus a fine "straighten" angle) and crops a photo.
 * The rotated image is drawn on a canvas; the crop box is positioned over it in fractions.
 */
export function PhotoEditor({ image, title = 'Edit photo', saveLabel = 'Save', onSave, onClose }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [bitmap, setBitmap] = useState<ImageBitmap>()
  const [error, setError] = useState<string>()
  const [turns, setTurns] = useState(0)
  const [fine, setFine] = useState(0)
  const [crop, setCrop] = useState<Rect>(FULL)
  const [saving, setSaving] = useState(false)
  const drag = useRef<{ handle: Handle; startX: number; startY: number; start: Rect; box: DOMRect }>(undefined)

  useEffect(() => {
    let bmp: ImageBitmap | undefined
    createImageBitmap(image, { imageOrientation: 'from-image' })
      .then((b) => {
        bmp = b
        setBitmap(b)
      })
      .catch(() => setError('This photo couldn’t be opened for editing.'))
    return () => bmp?.close()
  }, [image])

  // Redraw the rotated image whenever the angle changes.
  useEffect(() => {
    if (bitmap && canvasRef.current) drawRotated(canvasRef.current, bitmap, turns * 90 + fine)
  }, [bitmap, turns, fine])

  const rotate = (dir: 1 | -1) => {
    setTurns((t) => (t + dir + 4) % 4)
    setCrop(FULL)
  }

  const start = (handle: Handle) => (e: ReactPointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const box = canvasRef.current!.getBoundingClientRect()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    drag.current = { handle, startX: e.clientX, startY: e.clientY, start: crop, box }
  }
  const move = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = (e.clientX - d.startX) / d.box.width
    const dy = (e.clientY - d.startY) / d.box.height
    const s = d.start
    if (d.handle === 'move') {
      setCrop({ ...s, x: clamp(s.x + dx, 0, 1 - s.w), y: clamp(s.y + dy, 0, 1 - s.h) })
      return
    }
    let { x, y, w, h } = s
    const right = s.x + s.w
    const bottom = s.y + s.h
    if (d.handle.includes('w')) {
      x = clamp(s.x + dx, 0, right - MIN)
      w = right - x
    }
    if (d.handle.includes('e')) w = clamp(s.w + dx, MIN, 1 - s.x)
    if (d.handle.includes('n')) {
      y = clamp(s.y + dy, 0, bottom - MIN)
      h = bottom - y
    }
    if (d.handle.includes('s')) h = clamp(s.h + dy, MIN, 1 - s.y)
    setCrop({ x, y, w, h })
  }
  const end = () => (drag.current = undefined)

  const save = async () => {
    if (!bitmap) return
    setSaving(true)
    try {
      onSave(await renderEdit(bitmap, turns * 90 + fine, crop, image.type))
    } catch {
      setError('Couldn’t save the edited photo.')
      setSaving(false)
    }
  }

  const changed = turns !== 0 || fine !== 0 || crop !== FULL
  const pct = (n: number) => `${n * 100}%`

  return (
    <div className="modal" role="dialog" aria-label={title}>
      <div className="modal-body photo-editor">
        <h2>{title}</h2>
        {error && <p className="error">{error}</p>}
        <div className="editor-stage">
          <div className="editor-frame" onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
            <canvas ref={canvasRef} aria-label="Photo being edited" />
            {bitmap && (
              <div
                className="crop-box"
                style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.w), height: pct(crop.h) }}
                onPointerDown={start('move')}
                aria-label="Crop area: drag to move"
              >
                {(['nw', 'ne', 'sw', 'se'] as const).map((h) => (
                  <span key={h} className={`crop-handle ${h}`} onPointerDown={start(h)} aria-label={`Resize crop from ${h} corner`} />
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="editor-tools">
          <button type="button" onClick={() => rotate(-1)} aria-label="Rotate left">
            ⟲
          </button>
          <label className="straighten">
            <span className="small muted">Straighten {fine > 0 ? '+' : ''}{fine}°</span>
            <input type="range" min={-45} max={45} step={1} value={fine} onChange={(e) => (setFine(Number(e.target.value)), setCrop(FULL))} />
          </label>
          <button type="button" onClick={() => rotate(1)} aria-label="Rotate right">
            ⟳
          </button>
        </div>
        <p className="muted small">Drag the corners to crop. Turn the photo so text reads left to right for best text recognition.</p>
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            disabled={!changed}
            onClick={() => {
              setTurns(0)
              setFine(0)
              setCrop(FULL)
            }}
          >
            Reset
          </button>
          <button type="button" className="primary" disabled={!bitmap || !changed || saving} onClick={save}>
            {saving ? 'Saving…' : saveLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Size of the box that holds a w×h image rotated by `deg`. */
function rotatedSize(w: number, h: number, deg: number) {
  const r = (deg * Math.PI) / 180
  const c = Math.abs(Math.cos(r))
  const s = Math.abs(Math.sin(r))
  return { w: Math.round(w * c + h * s), h: Math.round(w * s + h * c) }
}

/** Draws the image rotated about its centre, on a white background (best for text recognition). */
function drawRotated(canvas: HTMLCanvasElement, bmp: ImageBitmap, deg: number) {
  const { w, h } = rotatedSize(bmp.width, bmp.height, deg)
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.translate(w / 2, h / 2)
  ctx.rotate((deg * Math.PI) / 180)
  ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2)
}

async function renderEdit(bmp: ImageBitmap, deg: number, crop: Rect, type: string): Promise<Blob> {
  const rotated = document.createElement('canvas')
  drawRotated(rotated, bmp, deg)
  const sx = Math.round(crop.x * rotated.width)
  const sy = Math.round(crop.y * rotated.height)
  const sw = Math.max(1, Math.round(crop.w * rotated.width))
  const sh = Math.max(1, Math.round(crop.h * rotated.height))
  const out = document.createElement('canvas')
  out.width = sw
  out.height = sh
  out.getContext('2d')!.drawImage(rotated, sx, sy, sw, sh, 0, 0, sw, sh)
  const mime = type === 'image/png' ? 'image/png' : 'image/jpeg'
  return new Promise((res, rej) => out.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), mime, 0.9))
}
