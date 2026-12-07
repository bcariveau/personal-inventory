import { useId, useState, type KeyboardEvent } from 'react'
import { closeMatch, rankSuggestions, type VocabEntry } from '../lib/vocab'

interface Props {
  value: string
  onChange: (v: string) => void
  /** A suggestion was chosen (tapped, or Enter on a highlighted one). */
  onPick: (entry: VocabEntry) => void
  /** Enter with no suggestion highlighted. */
  onEnter?: () => void
  vocab: VocabEntry[]
  /** Words not to suggest (e.g. tags already added). */
  exclude?: string[]
  /** After leaving the field, offer the existing word if what was typed looks like a variant of it. */
  hintCloseMatch?: boolean
  placeholder?: string
  ariaLabel: string
  className?: string
  id?: string
  /** Show the list in the page flow instead of floating over it (for bottom sheets near the screen edge). */
  inline?: boolean
}

/**
 * A text input with a dropdown of words used before, most used first. Typing filters them (close
 * misspellings included); anything new can still be typed.
 */
export function SuggestInput({ value, onChange, onPick, onEnter, vocab, exclude, hintCloseMatch, placeholder, ariaLabel, className, id, inline }: Props) {
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const all = rankSuggestions(value, vocab, exclude)
  // Hide the list when it only repeats exactly what's typed.
  const list = all.length === 1 && all[0].value === value.trim() ? [] : all
  const showList = open && list.length > 0
  const hint =
    hintCloseMatch && !open
      ? closeMatch(
          value,
          vocab.filter((v) => !(exclude ?? []).includes(v.value)),
        )
      : undefined

  const pick = (e: VocabEntry) => {
    onPick(e)
    setActive(-1)
    // Close after a choice so the list doesn't cover what's below (e.g. a Done button).
    setOpen(false)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && list.length) {
      e.preventDefault()
      setOpen(true)
      setActive((a) => (a + 1) % list.length)
    } else if (e.key === 'ArrowUp' && list.length) {
      e.preventDefault()
      setActive((a) => (a <= 0 ? list.length - 1 : a - 1))
    } else if (e.key === 'Enter') {
      if (showList && active >= 0) {
        e.preventDefault()
        pick(list[active])
      } else if (onEnter) {
        e.preventDefault()
        onEnter()
        setOpen(false)
      }
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div className={`suggest ${className ?? ''}`}>
      <input
        id={id}
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        className={className?.includes('invalid') ? 'invalid' : undefined}
        onChange={(e) => {
          onChange(e.target.value)
          setOpen(true)
          setActive(-1)
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {showList && (
        <ul className={`suggest-list${inline ? ' inline' : ''}`} role="listbox" id={listId}>
          {list.map((e, i) => (
            <li
              key={e.value}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : undefined}
              // Keep focus in the input so the list doesn't close before the tap registers.
              onPointerDown={(ev) => ev.preventDefault()}
              onClick={() => pick(e)}
            >
              <span>{e.value}</span>
              <span className="muted small">{e.count}×</span>
            </li>
          ))}
        </ul>
      )}
      {hint && (
        <button type="button" className="link-btn small did-you-mean" onClick={() => pick(hint)}>
          Did you mean “{hint.value}”?
        </button>
      )}
    </div>
  )
}
