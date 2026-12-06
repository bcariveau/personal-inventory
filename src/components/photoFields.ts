import { createContext, useContext } from 'react'

/** Which field (and unit, for per-unit details) a photo or text scan is for. */
export interface FieldTarget {
  key: string
  unitId?: string
}

/** Provided by the item form so photo and "text from photo" fields can use its camera and photo list. */
export interface PhotoFields {
  /** The photo for an id, from the photos being edited. */
  photo: (id: string) => Blob | undefined
  /** Takes or picks a photo and stores it as the field's value. */
  pickPhoto: (target: FieldTarget) => void
  /** Takes or picks a photo, reads its text, and lets the user put it into the field. */
  scanText: (target: FieldTarget, label: string) => void
  /** Opens the crop & rotate editor for a photo. */
  editPhoto: (id: string) => void
}

export const PhotoFieldsContext = createContext<PhotoFields | undefined>(undefined)
export const usePhotoFields = () => useContext(PhotoFieldsContext)
