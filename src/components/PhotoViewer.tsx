import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Photo } from '../lib/db'
import { FIT, TAP_ZOOM, clampView, pinch, swipeStep, zoomAt, type View } from '../lib/zoom'
import { useObjectURL } from './hooks'

type Pt = { x: number; y: number }
type Gesture = { kind: 'one'; start: Pt; view: View; t0: number; moved: boolean } | { kind: 'pinch'; view: View; mid: Pt; dist: number } | { kind: 'none' }

/**
 * Full-screen photo viewer: swipe (or ‹ ›, arrow keys) between photos, pinch, double-tap or scroll to zoom,
 * drag to pan a zoomed photo. Back (or Esc) closes it.
 */
export function PhotoViewer({
  photos,
  index,
  alt,
  onIndex,
  onClose,
}: {
  photos: Photo[]
  index: number
  alt: string
  onIndex: (i: number) => void
  onClose: () => void
}) {
  const stage = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const pointers = useRef(new Map<number, Pt>())
  const gesture = useRef<Gesture>({ kind: 'none' })
  const lastTap = useRef<{ t: number; p: Pt }>(undefined)
  const [view, setView] = useState<View>(FIT)
  const [dx, setDx] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [width, setWidth] = useState(0)
  const viewRef = useRef(view)
  useLayoutEffect(() => {
    viewRef.current = view
  })
  const photo = photos[index]
  const zoomed = view.scale > 1.01

  useLayoutEffect(() => {
    const el = stage.current!
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  // Keep the page behind still, and put focus on Back for keyboard and screen-reader users.
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    back.current?.focus()
    return () => {
      document.body.style.overflow = prev
    }
  }, [])

  const sizes = () => {
    const s = stage.current!
    const i = img.current
    return { image: { w: i?.offsetWidth ?? 0, h: i?.offsetHeight ?? 0 }, stage: { w: s.clientWidth, h: s.clientHeight } }
  }
  const settle = (v: View) => {
    if (v.scale <= 1.01) return FIT
    const { image, stage: st } = sizes()
    return clampView(v, image, st)
  }
  /** A point relative to the stage centre. */
  const rel = (p: Pt): Pt => {
    const r = stage.current!.getBoundingClientRect()
    return { x: p.x - r.left - r.width / 2, y: p.y - r.top - r.height / 2 }
  }
  const go = (i: number) => {
    if (i < 0 || i >= photos.length || i === index) return
    // A new photo starts fitted.
    setView(FIT)
    onIndex(i)
  }
  const toggleZoom = (at: Pt) => setView((v) => (v.scale > 1.01 ? FIT : settle(zoomAt(v, TAP_ZOOM, at))))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft' && !zoomed) go(index - 1)
      else if (e.key === 'ArrowRight' && !zoomed) go(index + 1)
      else if (e.key === '+' || e.key === '=') setView((v) => settle(zoomAt(v, v.scale * 1.5, { x: 0, y: 0 })))
      else if (e.key === '-') setView((v) => settle(zoomAt(v, v.scale / 1.5, { x: 0, y: 0 })))
      else if (e.key === '0') setView(FIT)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Wheel and trackpad zoom. Added by hand because React's wheel listener is passive and can't stop the page scrolling.
  useEffect(() => {
    const el = stage.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const at = rel({ x: e.clientX, y: e.clientY })
      setView((v) => settle(zoomAt(v, v.scale * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), at)))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  const startOne = (p: Pt) => {
    gesture.current = { kind: 'one', start: p, view: viewRef.current, t0: performance.now(), moved: false }
  }
  const startPinch = () => {
    const [a, b] = [...pointers.current.values()]
    gesture.current = {
      kind: 'pinch',
      view: viewRef.current,
      mid: rel({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }),
      dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
    }
    setDx(0)
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    stage.current!.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    setDragging(true)
    if (pointers.current.size === 2) startPinch()
    else if (pointers.current.size === 1) startOne({ x: e.clientX, y: e.clientY })
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const g = gesture.current
    if (g.kind === 'pinch' && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()]
      const mid = rel({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
      setView(pinch(g.view, g.mid, mid, Math.hypot(a.x - b.x, a.y - b.y) / g.dist))
    } else if (g.kind === 'one') {
      const mx = e.clientX - g.start.x
      const my = e.clientY - g.start.y
      if (!g.moved && Math.hypot(mx, my) > 8) g.moved = true
      if (!g.moved) return
      if (g.view.scale > 1.01) {
        const { image, stage: st } = sizes()
        setView(clampView({ ...g.view, x: g.view.x + mx, y: g.view.y + my }, image, st))
      } else {
        // At either end the photo only gives a little, so it's clear there's nothing more.
        const edge = (mx > 0 && index === 0) || (mx < 0 && index === photos.length - 1)
        setDx(edge ? mx / 4 : mx)
      }
    }
  }
  const onPointerUp = (e: React.PointerEvent) => {
    if (!pointers.current.delete(e.pointerId)) return
    const g = gesture.current
    if (g.kind === 'pinch') {
      if (pointers.current.size === 1) {
        // One finger left on the glass: carry on panning from here.
        const [p] = [...pointers.current.values()]
        gesture.current = { kind: 'one', start: p, view: viewRef.current, t0: performance.now(), moved: true }
        return
      }
      setView(settle(viewRef.current))
    } else if (g.kind === 'one' && pointers.current.size === 0) {
      const now = performance.now()
      if (!g.moved) {
        const p = { x: e.clientX, y: e.clientY }
        const prev = lastTap.current
        if (prev && now - prev.t < 300 && Math.hypot(p.x - prev.p.x, p.y - prev.p.y) < 30) {
          toggleZoom(rel(p))
          lastTap.current = undefined
        } else lastTap.current = { t: now, p }
      } else if (g.view.scale <= 1.01) {
        const step = swipeStep(e.clientX - g.start.x, now - g.t0, width)
        go(index + step)
      }
      setDx(0)
    }
    if (pointers.current.size === 0) {
      gesture.current = { kind: 'none' }
      setDragging(false)
    }
  }

  const tags = photo?.tags ?? []
  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label="Photo viewer">
      <div className="viewer-bar">
        <button ref={back} type="button" className="viewer-back" onClick={onClose}>
          ‹ Back
        </button>
        {photos.length > 1 && (
          <span className="viewer-count" aria-live="polite">
            {index + 1} / {photos.length}
          </span>
        )}
        <button type="button" className="viewer-zoom" onClick={() => toggleZoom({ x: 0, y: 0 })} aria-label={zoomed ? 'Zoom out' : 'Zoom in'}>
          {zoomed ? '−' : '+'}
        </button>
      </div>
      <div
        ref={stage}
        className={`viewer-stage${zoomed ? ' zoomed' : ''}${dragging ? ' dragging' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div className="viewer-track" style={{ transform: `translate3d(${-index * width + dx}px, 0, 0)` }}>
          {photos.map((p, i) => (
            <div key={p.id} className="viewer-slide" aria-hidden={i !== index}>
              {/* Only the photos either side of this one are decoded. */}
              {Math.abs(i - index) <= 1 && (
                <ViewerImage
                  blob={p.blob}
                  alt={p.tags?.length ? `${alt}: ${p.tags.join(', ')}` : alt}
                  imgRef={i === index ? img : undefined}
                  style={i === index ? { transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})` } : undefined}
                />
              )}
            </div>
          ))}
        </div>
        {photos.length > 1 && !zoomed && (
          <>
            <button
              type="button"
              className="viewer-nav prev"
              onClick={() => go(index - 1)}
              disabled={index === 0}
              aria-label="Previous photo"
              onPointerDown={(e) => e.stopPropagation()}
            >
              ‹
            </button>
            <button
              type="button"
              className="viewer-nav next"
              onClick={() => go(index + 1)}
              disabled={index === photos.length - 1}
              aria-label="Next photo"
              onPointerDown={(e) => e.stopPropagation()}
            >
              ›
            </button>
          </>
        )}
      </div>
      {tags.length > 0 && (
        <div className="viewer-tags">
          {tags.map((t) => (
            <span key={t} className="tag-chip">
              {t}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function ViewerImage({ blob, alt, imgRef, style }: { blob: Blob; alt: string; imgRef?: React.Ref<HTMLImageElement>; style?: React.CSSProperties }) {
  const url = useObjectURL(blob)
  return url ? <img ref={imgRef} src={url} alt={alt} style={style} draggable={false} /> : null
}
