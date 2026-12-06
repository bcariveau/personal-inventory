import type { Photo } from './db'

/** Downscale an image file to keep IndexedDB usage reasonable. */
export async function resizeImage(file: Blob, maxDim = 1600, quality = 0.85): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size < 1_000_000) return file
    const w = Math.round(bitmap.width * scale)
    const h = Math.round(bitmap.height * scale)
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h)
    bitmap.close()
    return await new Promise((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', quality),
    )
  } catch {
    return file
  }
}

/**
 * The photo to show first for an item: the one the user featured, else the oldest shared photo,
 * else the oldest unit photo. Photo-field photos (receipts and the like) are never used.
 */
export function pickFeatured<T extends Pick<Photo, 'id' | 'attr' | 'createdAt' | 'unitId'>>(photos: T[], featuredId?: string): T | undefined {
  const usable = photos.filter((p) => !p.attr).sort((a, b) => a.createdAt - b.createdAt)
  return usable.find((p) => p.id === featuredId) ?? usable.find((p) => !p.unitId) ?? usable[0]
}
