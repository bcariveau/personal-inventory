import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { countVocabulary, type VocabEntry } from '../lib/vocab'

/** Every photo tag in use, most used first. */
export function useTagVocabulary(): VocabEntry[] {
  return useLiveQuery(async () => countVocabulary((await db.photos.toArray()).flatMap((p) => p.tags ?? [])), []) ?? []
}

/** Every custom field name in use across items, most used first, with its most common type. */
export function useFieldNameVocabulary(): VocabEntry[] {
  return (
    useLiveQuery(async () => {
      const customs = (await db.items.toArray()).flatMap((i) => i.customAttributes)
      return countVocabulary(
        customs.map((c) => c.name),
        customs.map((c) => c.type ?? 'text'),
      )
    }, []) ?? []
  )
}
