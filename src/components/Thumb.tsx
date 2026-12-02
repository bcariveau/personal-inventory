import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { useObjectURL } from './hooks'

export function Thumb({ itemId, name }: { itemId: string; name: string }) {
  const photo = useLiveQuery(() => db.photos.where('itemId').equals(itemId).first(), [itemId])
  const url = useObjectURL(photo?.blob)
  return url ? (
    <img className="thumb" src={url} alt="" />
  ) : (
    <div className="thumb thumb-empty" aria-hidden>
      {name.trim().charAt(0).toUpperCase() || '?'}
    </div>
  )
}

export function PhotoImg({ blob, alt }: { blob: Blob; alt: string }) {
  const url = useObjectURL(blob)
  return url ? <img src={url} alt={alt} /> : null
}
