import type { ReactNode } from 'react'
import { CONDITIONS, type AttrValue } from '../lib/db'
import type { FieldInfo } from '../lib/units'
import { AttributeInput } from './AttributeInput'
import { canScanBarcodes } from './BarcodeScanner'

interface Props {
  field: FieldInfo
  id: string
  value: AttrValue | undefined
  onChange: (v: AttrValue | undefined) => void
  /** Opens the barcode scanner for this field (serial number / UPC). */
  onScan?: () => void
  /** Hides the label (e.g. custom attribute rows, which have their own name input). */
  bare?: boolean
  /** The unit this input edits, for per-unit details. */
  unitId?: string
}

/** Input for any item detail: core field, category attribute or custom attribute. */
export function FieldInput({ field, id, value, onChange, onScan, bare, unitId }: Props) {
  if (field.def) return <AttributeInput id={id} def={field.def} value={value} onChange={onChange} target={{ key: field.key, unitId }} bare={bare} />
  const str = value === undefined ? '' : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value)
  const set = (s: string) => onChange(s === '' ? undefined : s)
  let input: ReactNode
  switch (field.key) {
    case 'condition':
      input = (
        <select id={id} value={str} onChange={(e) => set(e.target.value)}>
          <option value="">—</option>
          {CONDITIONS.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      )
      break
    case 'price':
      input = <input id={id} type="number" inputMode="decimal" step="0.01" min={0} value={str} onChange={(e) => set(e.target.value)} />
      break
    case 'purchaseDate':
      input = <input id={id} type="date" value={str} onChange={(e) => set(e.target.value)} />
      break
    case 'location':
      input = <input id={id} list="locations" value={str} onChange={(e) => set(e.target.value)} />
      break
    case 'notes':
      input = <textarea id={id} rows={field.kind === 'core' && !bare ? 3 : 2} value={str} onChange={(e) => set(e.target.value)} />
      break
    case 'serialNumber':
    case 'upc':
      input = (
        <div className="input-row">
          <input
            id={id}
            inputMode={field.key === 'upc' ? 'numeric' : undefined}
            autoCapitalize={field.key === 'serialNumber' ? 'characters' : undefined}
            value={str}
            onChange={(e) => set(e.target.value)}
          />
          {onScan && canScanBarcodes() && (
            <button type="button" className="icon-btn" onClick={onScan} aria-label={`Scan barcode for ${field.label}`}>
              ▦
            </button>
          )}
        </div>
      )
      break
    default:
      input = <input id={id} aria-label={bare ? `${field.label} value` : undefined} placeholder={bare ? 'Value' : undefined} value={str} onChange={(e) => set(e.target.value)} />
  }
  if (bare) return input
  return (
    <div className="field">
      <label htmlFor={id}>{field.label}</label>
      {input}
    </div>
  )
}

/** Shown instead of an input when a detail is tracked per unit. */
export function PerUnitNote({ label, bare, onJump }: { label: string; bare?: boolean; onJump?: () => void }) {
  const note = (
    <button type="button" className="per-unit-note" onClick={onJump}>
      Per unit · set in Units
    </button>
  )
  if (bare) return note
  return (
    <div className="field">
      <span className="label">{label}</span>
      {note}
    </div>
  )
}
