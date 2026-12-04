import { useEffect, useState } from 'react'
import { extractSuggestions, recognize, type OcrSuggestion } from '../lib/ocr'
import { useObjectURL } from './hooks'

export interface OcrTarget {
  key: string
  label: string
}

interface Props {
  image: Blob
  targets: OcrTarget[]
  onApply: (targetKey: string, value: string) => void
  onClose: () => void
  /** Reading text for one field: tapping a line or suggestion fills it directly, and all text can be used at once. */
  single?: boolean
}

/** Runs on-device text recognition on a photo and lets the user send text into form fields. */
export function OcrPanel({ image, targets, onApply, onClose, single }: Props) {
  const url = useObjectURL(image)
  const [lines, setLines] = useState<string[]>()
  const [suggestions, setSuggestions] = useState<OcrSuggestion[]>([])
  const [progress, setProgress] = useState<{ p: number; status: string }>({ p: 0, status: 'Starting…' })
  const [error, setError] = useState<string>()
  const [selected, setSelected] = useState<string>()
  const [applied, setApplied] = useState<string[]>([])

  useEffect(() => {
    let cancelled = false
    recognize(image, (p, status) => !cancelled && setProgress({ p, status }))
      .then((l) => {
        if (cancelled) return
        setLines(l)
        setSuggestions(extractSuggestions(l))
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      cancelled = true
    }
  }, [image])

  const apply = (key: string, value: string, label: string) => {
    onApply(key, value)
    setApplied((a) => [...a, `${label}: ${value}`])
    setSelected(undefined)
  }

  return (
    <div className="modal" role="dialog" aria-label="Read text from photo">
      <div className="modal-body ocr">
        <div className="ocr-head">
          {url && <img src={url} alt="" />}
          <div>
            <h2>Read text</h2>
            <p className="muted small">{single ? `Tap a line to put it into ${targets[0].label}. You can edit it afterwards.` : 'Tap a line to put it into a field.'}</p>
          </div>
        </div>

        {error && <p className="error">Text recognition failed: {error}</p>}
        {!lines && !error && (
          <div className="progress">
            <progress value={progress.p} max={1} />
            <span className="muted small">{progress.status}</span>
          </div>
        )}

        {suggestions.length > 0 && (
          <section>
            <h3>Suggestions</h3>
            <div className="chips">
              {suggestions.map((s, i) => (
                <button key={i} type="button" className="chip" onClick={() => (single ? apply(targets[0].key, s.value, targets[0].label) : apply(s.field, s.value, s.label))}>
                  <span className="muted">{s.label}</span> {s.value}
                </button>
              ))}
            </div>
          </section>
        )}

        {lines && (
          <section>
            <h3>Recognized text</h3>
            {lines.length === 0 && <p className="muted">No text found. Try a closer, well-lit photo.</p>}
            <ul className="ocr-lines">
              {lines.map((l, i) => (
                <li key={i}>
                  <button
                    type="button"
                    className={selected === l ? 'active' : ''}
                    onClick={() => (single ? apply(targets[0].key, l, targets[0].label) : setSelected(selected === l ? undefined : l))}
                  >
                    {l}
                  </button>
                  {selected === l && (
                    <div className="chips">
                      {targets.map((t) => (
                        <button key={t.key} type="button" className="chip" onClick={() => apply(t.key, l, t.label)}>
                          {t.label}
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {single && lines.length > 1 && (
              <button type="button" className="block" onClick={() => apply(targets[0].key, lines.join(' '), targets[0].label)}>
                Use all the text
              </button>
            )}
          </section>
        )}

        {applied.length > 0 && (
          <p className="muted small" role="status">
            ✓ {applied.join(' · ')}
          </p>
        )}
        <button type="button" className="primary" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}
