import type { ReactNode } from 'react'
import type { AttributeDef, AttrValue } from '../lib/db'
import { getCurrency } from '../lib/format'
import { usePhotoFields, type FieldTarget } from './photoFields'
import { PhotoImg } from './Thumb'

interface Props {
  def: AttributeDef
  value: AttrValue | undefined
  onChange: (v: AttrValue | undefined) => void
  id?: string
  /** The detail key and unit this input edits; needed by photo and "text from photo" inputs. */
  target?: FieldTarget
  /** Leaves out the label (the caller shows the name itself). */
  bare?: boolean
}

function currencySymbol() {
  try {
    return (
      new Intl.NumberFormat(undefined, { style: 'currency', currency: getCurrency() }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? '$'
    )
  } catch {
    return '$'
  }
}

export function AttributeInput({ def, value, onChange, id = `attr-${def.id}`, target, bare }: Props) {
  const photos = usePhotoFields()
  const str = value === undefined ? '' : String(value)
  if (def.type === 'boolean') {
    return (
      <label className="check">
        <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        {def.name}
      </label>
    )
  }
  let input: ReactNode
  switch (def.type) {
    case 'select':
      input = (
        <select id={id} value={str} onChange={(e) => onChange(e.target.value || undefined)}>
          <option value="">—</option>
          {(def.options ?? []).map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      )
      break
    case 'currency':
      input = (
        <div className="money">
          <span aria-hidden>{currencySymbol()}</span>
          <input
            id={id}
            type="number"
            inputMode="decimal"
            step="0.01"
            min={0}
            aria-label={bare ? def.name : undefined}
            value={str}
            onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
          />
        </div>
      )
      break
    case 'photo': {
      const blob = typeof value === 'string' ? photos?.photo(value) : undefined
      input = (
        <div className="photo-field" id={id}>
          {blob && <PhotoImg blob={blob} alt={def.name} />}
          <div className="photo-field-actions">
            <button type="button" disabled={!photos || !target} onClick={() => photos!.pickPhoto(target!)}>
              📷 {blob ? 'Replace' : 'Add photo'}
            </button>
            {blob && (
              <button type="button" className="icon-btn" aria-label={`Crop or rotate ${def.name} photo`} title="Crop & rotate" onClick={() => photos!.editPhoto(String(value))}>
                ✎
              </button>
            )}
            {value !== undefined && (
              <button type="button" className="icon-btn" aria-label={`Remove ${def.name} photo`} onClick={() => onChange(undefined)}>
                ✕
              </button>
            )}
          </div>
        </div>
      )
      break
    }
    case 'ocr':
      input = (
        <div className="input-row">
          <input id={id} aria-label={bare ? def.name : undefined} placeholder="Scan or type" value={str} onChange={(e) => onChange(e.target.value || undefined)} />
          <button
            type="button"
            className="icon-btn"
            disabled={!photos || !target}
            onClick={() => photos!.scanText(target!, def.name)}
            aria-label={`Read ${def.name} from a photo`}
            title="Read from a photo"
          >
            🔎
          </button>
        </div>
      )
      break
    default: {
      const type = def.type === 'number' ? 'number' : def.type === 'date' ? 'date' : def.type === 'url' ? 'url' : 'text'
      input = (
        <input
          id={id}
          type={type}
          inputMode={def.type === 'number' ? 'decimal' : undefined}
          step={def.type === 'number' ? 'any' : undefined}
          aria-label={bare ? def.name : undefined}
          placeholder={bare ? 'Value' : undefined}
          value={str}
          onChange={(e) => {
            const raw = e.target.value
            if (raw === '') return onChange(undefined)
            onChange(def.type === 'number' ? Number(raw) : raw)
          }}
        />
      )
    }
  }
  if (bare) return input
  return (
    <div className="field">
      {def.type === 'photo' ? <span className="label">{def.name}</span> : <label htmlFor={id}>{def.name}</label>}
      {input}
    </div>
  )
}
