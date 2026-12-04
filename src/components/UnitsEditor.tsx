import { useState, type ReactNode } from 'react'
import type { AttrValue } from '../lib/db'
import {
  PHOTOS_KEY,
  distinctUnitValues,
  removeUnit,
  resizeUnits,
  splitField,
  unitIsEmpty,
  unitLabel,
  unsplitField,
  type FieldInfo,
  type FieldModel,
} from '../lib/units'
import { FieldInput } from './FieldInput'

interface Props {
  model: FieldModel
  setModel: (fn: (m: FieldModel) => FieldModel) => void
  /** Every detail that can be split, likely-unique ones first. */
  fields: FieldInfo[]
  /** The item's quantity, used to create units the first time a detail is split. */
  quantity: number
  /** Units added during this edit, highlighted so the user can fill them in. */
  newUnits: Set<string>
  onAdded: (ids: string[]) => void
  onScan: (unitId: string, key: string) => void
  onReadLabel: (unitId: string) => void
  /** The unit's photos and add-photo button, when photos are tracked per unit. */
  unitPhotos: (unitId: string) => ReactNode
  unitHasPhotos: (unitId: string) => boolean
}

const fmt = (v: AttrValue) => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v))

/** Before sharing a per-unit detail again: asks to confirm if the units' values differ (all but one are discarded). */
export function confirmMerge(model: FieldModel, f: FieldInfo): boolean {
  const values = distinctUnitValues(model, f.key)
  if (values.length <= 1) return true
  return confirm(
    `Your units have ${values.length} different ${f.label.toLowerCase()} values. Sharing one value for all of them keeps only “${fmt(values[0])}” and discards the others.`,
  )
}

export function UnitsEditor({ model, setModel, fields, quantity, newUnits, onAdded, onScan, onReadLabel, unitPhotos, unitHasPhotos }: Props) {
  const [showAll, setShowAll] = useState(false)
  // Details toggled during this edit stay listed, so unticking one doesn't make it vanish.
  const [touched, setTouched] = useState<Set<string>>(() => new Set(model.perUnit))
  const split = model.units.length > 0
  const byKey = new Map(fields.map((f) => [f.key, f]))
  const perUnitFields = model.perUnit.map((k) => byKey.get(k)).filter((f): f is FieldInfo => !!f && f.key !== PHOTOS_KEY)
  const photosPerUnit = model.perUnit.includes(PHOTOS_KEY)
  const hasDetails = (u: FieldModel['units'][number]) => !unitIsEmpty(u) || unitHasPhotos(u.id)
  const visible = showAll ? fields : fields.filter((f) => f.likelyUnique || f.kind === 'custom' || model.perUnit.includes(f.key) || touched.has(f.key))
  const hidden = fields.length - visible.length

  const toggle = (f: FieldInfo, on: boolean) => {
    setTouched((t) => new Set(t).add(f.key))
    if (on) return setModel((m) => splitField(m, f.key, quantity, f.likelyUnique))
    if (f.key === PHOTOS_KEY && model.units.some((u) => unitHasPhotos(u.id))) {
      if (!confirm('Photos taken for each unit will become shared photos of the whole item.')) return
    }
    if (!confirmMerge(model, f)) return
    setModel((m) => unsplitField(m, f.key))
  }

  const resize = (n: number) => {
    const res = n < model.units.length && model.units.slice(n).some(hasDetails) ? null : resizeUnits(model, n)
    if (!res) {
      alert(`Unit ${unitLabel(model.units[model.units.length - 1], model.units.length - 1)} has details. Remove it with its ✕ button instead.`)
      return
    }
    setModel(() => res.model)
    if (res.added.length) onAdded(res.added)
  }

  const setValue = (unitId: string, key: string, v: AttrValue | undefined) =>
    setModel((m) => ({
      ...m,
      units: m.units.map((u) => {
        if (u.id !== unitId) return u
        const values = { ...u.values }
        if (v === undefined) delete values[key]
        else values[key] = v
        return { ...u, values }
      }),
    }))

  const copyPrevious = (index: number) =>
    setModel((m) => {
      const prev = m.units[index - 1]
      const units = [...m.units]
      const values = { ...units[index].values }
      for (const f of perUnitFields) if (!f.likelyUnique && prev.values[f.key] !== undefined) values[f.key] = prev.values[f.key]
      units[index] = { ...units[index], values }
      return { ...m, units }
    })

  return (
    <fieldset className="units" id="units">
      <legend>Units</legend>
      <p className="muted small">
        {split
          ? 'Ticked details are kept separately for every unit. Everything else is shared by all of them.'
          : `Have ${quantity} of these? Tick any detail that differs between them, like serial numbers, to track each one separately.`}
      </p>
      <div className="split-picker">
        {visible.map((f) => (
          <label key={f.key} className="check">
            <input type="checkbox" checked={model.perUnit.includes(f.key)} onChange={(e) => toggle(f, e.target.checked)} />
            {f.label}
            {f.likelyUnique && !model.perUnit.includes(f.key) && <span className="tag">suggested</span>}
          </label>
        ))}
      </div>
      {(hidden > 0 || showAll) && (
        <button type="button" className="link-btn" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show fewer details' : `Show ${hidden} more detail${hidden === 1 ? '' : 's'}`}
        </button>
      )}

      {split && (
        <>
          <div className="unit-count">
            <span>
              <strong>{model.units.length}</strong> unit{model.units.length === 1 ? '' : 's'}
            </span>
            <div className="stepper">
              <button type="button" aria-label="Remove last unit" disabled={model.units.length <= 1} onClick={() => resize(model.units.length - 1)}>
                −
              </button>
              <button type="button" aria-label="Add a unit" onClick={() => resize(model.units.length + 1)}>
                +
              </button>
            </div>
          </div>
          <ol className="unit-list">
            {model.units.map((u, i) => (
              <li key={u.id} id={`unit-${u.id}`} className={`unit-card${newUnits.has(u.id) ? ' new' : ''}`}>
                <div className="unit-head">
                  <strong className="unit-num">#{i + 1}</strong>
                  <input
                    className="unit-label"
                    aria-label={`Label for unit ${i + 1}`}
                    placeholder="Label (optional)"
                    value={u.label ?? ''}
                    onChange={(e) => setModel((m) => ({ ...m, units: m.units.map((x) => (x.id === u.id ? { ...x, label: e.target.value } : x)) }))}
                  />
                  {newUnits.has(u.id) && <span className="tag new">new</span>}
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Remove unit ${i + 1}`}
                    disabled={model.units.length <= 1}
                    onClick={() => {
                      const msg = unitHasPhotos(u.id) ? `Remove unit #${i + 1}? Its details are deleted and its photos become shared photos.` : `Remove unit #${i + 1} and its details?`
                      if (hasDetails(u) && !confirm(msg)) return
                      setModel((m) => removeUnit(m, u.id))
                    }}
                  >
                    ✕
                  </button>
                </div>
                <div className="grid2">
                  {perUnitFields.map((f) => (
                    <FieldInput
                      key={f.key}
                      field={f}
                      id={`u-${u.id}-${f.key}`}
                      value={u.values[f.key]}
                      onChange={(v) => setValue(u.id, f.key, v)}
                      onScan={() => onScan(u.id, f.key)}
                      unitId={u.id}
                    />
                  ))}
                </div>
                {photosPerUnit && unitPhotos(u.id)}
                <div className="actions wrap unit-actions">
                  <button type="button" onClick={() => onReadLabel(u.id)}>
                    🔎 Read label
                  </button>
                  {i > 0 && newUnits.has(u.id) && perUnitFields.some((f) => !f.likelyUnique) && (
                    <button type="button" onClick={() => copyPrevious(i)}>
                      Same as #{i}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <button type="button" className="block" onClick={() => resize(model.units.length + 1)}>
            + Add a unit
          </button>
        </>
      )}
    </fieldset>
  )
}
