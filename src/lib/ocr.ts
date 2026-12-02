import type { Worker } from 'tesseract.js'

let workerPromise: Promise<Worker> | undefined
let onProgressRef: ((p: number, status: string) => void) | undefined

/** Lazily creates a single Tesseract worker, loading everything from ./ocr/ on our own origin. */
export function getOcrWorker(onProgress?: (p: number, status: string) => void): Promise<Worker> {
  if (!workerPromise) {
    const base = new URL('ocr/', document.baseURI).href
    workerPromise = import('tesseract.js')
      .then(({ createWorker, OEM }) =>
        createWorker('eng', OEM.LSTM_ONLY, {
          workerPath: base + 'worker.min.js',
          corePath: base,
          langPath: base,
          workerBlobURL: false,
          logger: (m) => onProgressRef?.(m.progress, m.status),
        }),
      )
      .catch((e) => {
        workerPromise = undefined
        throw e
      })
  }
  onProgressRef = onProgress
  return workerPromise
}

export async function recognize(image: Blob, onProgress?: (p: number, status: string) => void): Promise<string[]> {
  const worker = await getOcrWorker(onProgress)
  onProgressRef = onProgress
  const { data } = await worker.recognize(image)
  return data.text
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 1)
}

export interface OcrSuggestion {
  field: 'serialNumber' | 'upc' | 'model' | 'price'
  label: string
  value: string
}

// OCR often misreads the slash in "S/N" as I, l, 1 or |.
const SERIAL_RE = /\b(?:S\s?[/Il1|]?\s?N|SER(?:IAL)?\.?\s*(?:NO\.?|NUMBER|#)?)\s*[:#.\-]\s*([A-Z0-9][A-Z0-9\-]{3,})|\bSERIAL\s+(?:NO\.?|NUMBER|#)?\s*([A-Z0-9][A-Z0-9\-]{3,})/i
const MODEL_RE = /\b(?:MODEL|MOD(?:EL)?\.?\s*(?:NO\.?|#)?|M\/N|P\/N|PART\s*(?:NO\.?|#))\s*[:#.\-]?\s*([A-Z0-9][A-Z0-9\-./]{2,})/i
const PRICE_RE = /\$\s?(\d{1,6}(?:[.,]\d{2})?)\b/

/** UPC-A / EAN-13 / EAN-8 check digit validation. */
export function isValidGtin(code: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false
  const digits = code.split('').map(Number)
  const check = digits.pop()!
  const sum = digits.reverse().reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === check
}

/** Picks likely serial number, model, UPC and price values out of recognized text lines. */
export function extractSuggestions(lines: string[]): OcrSuggestion[] {
  const out: OcrSuggestion[] = []
  const add = (s: OcrSuggestion) => {
    if (!out.some((o) => o.field === s.field && o.value === s.value)) out.push(s)
  }
  for (const line of lines) {
    const serial = line.match(SERIAL_RE)
    if (serial) add({ field: 'serialNumber', label: 'Serial number', value: (serial[1] ?? serial[2]).toUpperCase() })
    const model = line.match(MODEL_RE)
    if (model) add({ field: 'model', label: 'Model', value: model[1].toUpperCase() })
    const price = line.match(PRICE_RE)
    if (price) add({ field: 'price', label: 'Price', value: price[1].replace(',', '.') })
    for (const m of line.replace(/(\d)[ -](?=\d)/g, '$1').matchAll(/\b\d{8,14}\b/g)) {
      if (isValidGtin(m[0])) add({ field: 'upc', label: 'UPC', value: m[0] })
    }
  }
  return out
}
