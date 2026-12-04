import type { AttributeDef, AttrValue } from '../lib/db'

interface Props {
  def: AttributeDef
  value: AttrValue | undefined
  onChange: (v: AttrValue | undefined) => void
  id?: string
}

export function AttributeInput({ def, value, onChange, id = `attr-${def.id}` }: Props) {
  if (def.type === 'boolean') {
    return (
      <label className="check">
        <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        {def.name}
      </label>
    )
  }
  let input
  if (def.type === 'select') {
    input = (
      <select id={id} value={String(value ?? '')} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">—</option>
        {(def.options ?? []).map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    )
  } else {
    const type = def.type === 'number' ? 'number' : def.type === 'date' ? 'date' : def.type === 'url' ? 'url' : 'text'
    input = (
      <input
        id={id}
        type={type}
        inputMode={def.type === 'number' ? 'decimal' : undefined}
        step={def.type === 'number' ? 'any' : undefined}
        value={value === undefined ? '' : String(value)}
        onChange={(e) => {
          const raw = e.target.value
          if (raw === '') return onChange(undefined)
          onChange(def.type === 'number' ? Number(raw) : raw)
        }}
      />
    )
  }
  return (
    <div className="field">
      <label htmlFor={id}>{def.name}</label>
      {input}
    </div>
  )
}
