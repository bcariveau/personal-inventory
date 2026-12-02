import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { db, deleteCategory, newId, nextVersion, saveCategory, type AttributeDef, type AttrType, type Category } from '../lib/db'

const TYPES: { value: AttrType; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'boolean', label: 'Yes / No' },
  { value: 'select', label: 'Choice list' },
  { value: 'url', label: 'Link' },
]

export default function CategoryForm() {
  const { id } = useParams()
  const nav = useNavigate()
  const [original, setOriginal] = useState<Category>()
  const [name, setName] = useState('')
  const [attrs, setAttrs] = useState<(AttributeDef & { optionsText?: string })[]>([])
  const [loaded, setLoaded] = useState(!id)

  useEffect(() => {
    if (!id) return
    db.categories.get(id).then((c) => {
      if (!c) return nav('/categories', { replace: true })
      setOriginal(c)
      setName(c.name)
      setAttrs(c.attributes.map((a) => ({ ...a, optionsText: a.options?.join(', ') })))
      setLoaded(true)
    })
  }, [id, nav])

  if (!loaded) return null

  const patch = (i: number, p: Partial<AttributeDef & { optionsText?: string }>) =>
    setAttrs((a) => a.map((x, j) => (j === i ? { ...x, ...p } : x)))
  const move = (i: number, d: -1 | 1) =>
    setAttrs((a) => {
      const j = i + d
      if (j < 0 || j >= a.length) return a
      const n = [...a]
      ;[n[i], n[j]] = [n[j], n[i]]
      return n
    })

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    const now = Date.now()
    const cat: Category = {
      id: original?.id ?? newId(),
      name: name.trim(),
      attributes: attrs
        .filter((a) => a.name.trim())
        .map(({ optionsText, ...a }) => ({
          id: a.id,
          name: a.name.trim(),
          type: a.type,
          ...(a.type === 'select'
            ? { options: (optionsText ?? '').split(',').map((s) => s.trim()).filter(Boolean) }
            : {}),
        })),
      createdAt: original?.createdAt ?? now,
      updatedAt: nextVersion(original?.updatedAt),
    }
    await saveCategory(cat)
    nav('/categories', { replace: true })
  }

  const onDelete = async () => {
    if (!original) return
    const n = await db.items.where('categoryId').equals(original.id).count()
    const msg = n
      ? `Delete "${original.name}"? Its ${n} item(s) will become uncategorized; their category values will be kept as custom attributes.`
      : `Delete "${original.name}"?`
    if (!confirm(msg)) return
    await deleteCategory(original.id)
    nav('/categories', { replace: true })
  }

  return (
    <form className="page form" onSubmit={onSubmit}>
      <h1>{original ? 'Edit category' : 'New category'}</h1>
      <div className="field">
        <label htmlFor="cat-name">Name *</label>
        <input id="cat-name" required autoFocus={!original} value={name} onChange={(e) => setName(e.target.value)} />
      </div>

      <fieldset>
        <legend>Attributes</legend>
        {attrs.length === 0 && <p className="muted small">Add the fields every item in this category should have.</p>}
        {attrs.map((a, i) => (
          <div className="attr-def" key={a.id}>
            <div className="custom-row">
              <input placeholder="Attribute name" aria-label="Attribute name" value={a.name} onChange={(e) => patch(i, { name: e.target.value })} />
              <select aria-label="Type" value={a.type} onChange={(e) => patch(i, { type: e.target.value as AttrType })}>
                {TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            {a.type === 'select' && (
              <input
                placeholder="Choices, comma separated"
                aria-label="Choices"
                value={a.optionsText ?? ''}
                onChange={(e) => patch(i, { optionsText: e.target.value })}
              />
            )}
            <div className="attr-tools">
              <button type="button" className="icon-btn" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                ↑
              </button>
              <button type="button" className="icon-btn" aria-label="Move down" disabled={i === attrs.length - 1} onClick={() => move(i, 1)}>
                ↓
              </button>
              <button type="button" className="icon-btn" aria-label="Remove attribute" onClick={() => setAttrs(attrs.filter((_, j) => j !== i))}>
                ✕
              </button>
            </div>
          </div>
        ))}
        <button type="button" onClick={() => setAttrs([...attrs, { id: newId(), name: '', type: 'text' }])}>
          + Add attribute
        </button>
      </fieldset>

      <div className="actions sticky">
        {original && (
          <button type="button" className="danger" onClick={onDelete}>
            Delete
          </button>
        )}
        <button type="button" onClick={() => nav(-1)}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={!name.trim()}>
          Save
        </button>
      </div>
    </form>
  )
}
