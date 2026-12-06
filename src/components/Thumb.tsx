import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { pickFeatured } from '../lib/photos'
import { useObjectURL } from './hooks'

export function Thumb({ itemId, name, featured }: { itemId: string; name: string; featured?: string }) {
  // Attribute photos (receipts and the like) aren't used as the item's picture.
  const photo = useLiveQuery(async () => pickFeatured(await db.photos.where('itemId').equals(itemId).toArray(), featured), [itemId, featured])
  const url = useObjectURL(photo?.blob)
  return url ? (
    <img className="thumb" src={url} alt="" />
  ) : (
    <div className="thumb thumb-empty" aria-hidden>
      {name.trim().charAt(0).toUpperCase() || '?'}
    </div>
  )
}

export function PhotoImg({ blob, alt, className }: { blob: Blob; alt: string; className?: string }) {
  const url = useObjectURL(blob)
  return url ? <img src={url} alt={alt} className={className} /> : null
}

/** A stored photo by id, e.g. a photo attribute's value. */
export function StoredPhoto({ id, alt, className }: { id: string; alt: string; className?: string }) {
  const photo = useLiveQuery(() => db.photos.get(id), [id])
  return photo ? <PhotoImg blob={photo.blob} alt={alt} className={className} /> : null
}
