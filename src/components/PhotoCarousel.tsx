import { useEffect, useRef, useState } from 'react'
import type { Photo } from '../lib/db'
import { useObjectURL } from './hooks'

/**
 * One photo at a time across the top of an item: swipe or use ‹ › to move, tap to open full screen.
 * A strip of thumbnails underneath shows what else there is and jumps straight to it.
 */
export function PhotoCarousel({ photos, alt, activeId, onOpen }: { photos: Photo[]; alt: string; activeId?: string; onOpen: (id: string) => void }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [rawIndex, setIndex] = useState(0)
  const n = photos.length
  // Photos removed elsewhere (by sync) mustn't leave the index past the end.
  const index = Math.min(rawIndex, Math.max(0, n - 1))

  const scrollTo = (i: number) => {
    const el = scroller.current
    if (!el) return
    el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' })
  }
  // Follow the full-screen viewer, so closing it comes back to the photo that was open there.
  // (Scrolling fires onScroll, which updates the index.)
  const target = photos.findIndex((p) => p.id === activeId)
  useEffect(() => {
    const el = scroller.current
    if (el && target >= 0) el.scrollTo({ left: target * el.clientWidth, behavior: 'instant' })
  }, [target])

  const onScroll = () => {
    const el = scroller.current!
    const i = Math.round(el.scrollLeft / Math.max(el.clientWidth, 1))
    if (i !== index) setIndex(Math.min(n - 1, Math.max(0, i)))
  }

  const current = photos[index]
  return (
    <div className="carousel" aria-roledescription="carousel" aria-label="Photos">
      <div className="carousel-frame">
        <div ref={scroller} className="carousel-track" onScroll={onScroll}>
          {photos.map((p, i) => (
            <button
              key={p.id}
              type="button"
              className="carousel-slide"
              onClick={() => onOpen(p.id)}
              aria-label={`Photo ${i + 1} of ${n}${p.tags?.length ? `, ${p.tags.join(', ')}` : ''}. Open full screen`}
            >
              <Slide blob={p.blob} alt={p.tags?.length ? `${alt}: ${p.tags.join(', ')}` : alt} />
            </button>
          ))}
        </div>
        {n > 1 && (
          <>
            <span className="carousel-count">
              {index + 1} / {n}
            </span>
            <button type="button" className="carousel-nav prev" onClick={() => scrollTo(index - 1)} disabled={index === 0} aria-label="Previous photo">
              ‹
            </button>
            <button type="button" className="carousel-nav next" onClick={() => scrollTo(index + 1)} disabled={index === n - 1} aria-label="Next photo">
              ›
            </button>
          </>
        )}
        {current?.tags?.length ? (
          <div className="carousel-tags">
            {current.tags.map((t) => (
              <span key={t} className="tag-chip">
                {t}
              </span>
            ))}
          </div>
        ) : null}
        <span className="carousel-hint" aria-hidden>
          ⤢
        </span>
      </div>
      {n > 1 && (
        <div className="carousel-thumbs">
          {photos.map((p, i) => (
            <button
              key={p.id}
              type="button"
              className={i === index ? 'active' : undefined}
              aria-current={i === index}
              aria-label={`Show photo ${i + 1}`}
              onClick={() => scrollTo(i)}
            >
              <Small blob={p.blob} />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** The photo whole (nothing cropped), over a blurred, zoomed copy of itself to fill the frame. */
function Slide({ blob, alt }: { blob: Blob; alt: string }) {
  const url = useObjectURL(blob)
  if (!url) return null
  return (
    <>
      <img className="backdrop" src={url} alt="" aria-hidden draggable={false} />
      <img className="main" src={url} alt={alt} draggable={false} loading="lazy" />
    </>
  )
}

function Small({ blob }: { blob: Blob }) {
  const url = useObjectURL(blob)
  return url ? <img src={url} alt="" draggable={false} /> : null
}
