import { useState } from 'react'
import { normalize, type VocabEntry } from '../lib/vocab'
import { SuggestInput } from './SuggestInput'
import { PhotoImg } from './Thumb'

interface Props {
  photo: Blob
  tags: string[]
  onChange: (tags: string[]) => void
  vocab: VocabEntry[]
  onClose: () => void
}

/** Adds and removes a photo's tags, suggesting ones already used on other photos. */
export function PhotoTagsSheet({ photo, tags, onChange, vocab, onClose }: Props) {
  const [text, setText] = useState('')

  const add = (raw: string) => {
    const next = [...tags]
    for (const part of raw.split(',')) {
      const t = part.trim().replace(/\s+/g, ' ')
      if (!t) continue
      // Same word in another case or punctuation: use the spelling already in use.
      const known = vocab.find((v) => normalize(v.value) === normalize(t))?.value ?? t
      if (!next.some((x) => normalize(x) === normalize(known))) next.push(known)
    }
    onChange(next)
    setText('')
  }

  return (
    <div className="modal" role="dialog" aria-label="Photo tags">
      <div className="modal-body tags-sheet">
        <div className="ocr-head">
          <PhotoImg blob={photo} alt="" />
          <div>
            <h2>Tags</h2>
            <p className="muted small">Say what this photo shows, like “serial label” or “receipt”. Search finds items by these.</p>
          </div>
        </div>
        {tags.length > 0 && (
          <ul className="tag-list" aria-label="Tags on this photo">
            {tags.map((t) => (
              <li key={t} className="tag-chip">
                {t}
                <button type="button" aria-label={`Remove tag ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="input-row">
          <SuggestInput
            value={text}
            onChange={(v) => (v.endsWith(',') ? add(v) : setText(v))}
            onPick={(e) => add(e.value)}
            onEnter={() => add(text)}
            vocab={vocab}
            exclude={tags}
            placeholder={vocab.length ? 'Pick or type a tag' : 'Type a tag'}
            ariaLabel="Add a tag"
            inline
          />
          <button type="button" disabled={!text.trim()} onClick={() => add(text)}>
            Add
          </button>
        </div>
        <button type="button" className="primary" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}
