import type { Worker } from 'tesseract.js'

let workerPromise: Promise<Worker> | undefined
let onProgressRef: ((p: number, status: string) => void) | undefined

/** A tiny WebAssembly module using SIMD: it validates only where SIMD is supported. */
const SIMD_TEST = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])

/**
 * The engine build to use. Plain SIMD runs on every current phone browser; the newer "relaxed SIMD"
 * build Tesseract would otherwise pick is only slightly faster and is where downloads failed.
 */
function coreFile() {
  try {
    if (WebAssembly.validate(SIMD_TEST)) return 'tesseract-core-simd-lstm.wasm.js'
  } catch {
    /* no WebAssembly SIMD */
  }
  return 'tesseract-core-lstm.wasm.js'
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Downloads a file so the service worker (or browser cache) has it before the OCR worker asks for it.
 * Retries a few times, since a ~4 MB download on a weak phone connection can drop.
 */
async function prefetch(url: string, onBytes: (n: number) => void, tries = 4) {
  for (let attempt = 1; ; attempt++) {
    let got = 0
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const reader = res.body?.getReader()
      if (!reader) {
        const size = (await res.arrayBuffer()).byteLength
        onBytes(size)
        return
      }
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return
        got += value.byteLength
        onBytes(value.byteLength)
      }
    } catch (e) {
      onBytes(-got)
      if (attempt >= tries) throw e
      await sleep(1000 * 2 ** (attempt - 1))
    }
  }
}

/** Decoded sizes of the OCR files, for download progress. */
const APPROX_BYTES = 3_900_000 + 2_950_000 + 110_000

export class OcrDownloadError extends Error {
  constructor(cause: unknown) {
    super('Couldn’t download the text-recognition engine (about 7 MB). Check your connection and try again.')
    this.name = 'OcrDownloadError'
    this.cause = cause
  }
}

/** Lazily creates a single Tesseract worker, loading everything from ./ocr/ on our own origin. */
export function getOcrWorker(onProgress?: (p: number, status: string) => void): Promise<Worker> {
  onProgressRef = onProgress
  if (!workerPromise) {
    const base = new URL('ocr/', document.baseURI).href
    const core = base + coreFile()
    workerPromise = (async () => {
      let bytes = 0
      const progress = (n: number) => {
        bytes += n
        onProgressRef?.(Math.min(0.99, bytes / APPROX_BYTES), `Downloading text recognition… ${(bytes / 1e6).toFixed(1)} of ~7 MB`)
      }
      try {
        await Promise.all([prefetch(base + 'worker.min.js', progress), prefetch(core, progress), prefetch(base + 'eng.traineddata.gz', progress)])
      } catch (e) {
        throw new OcrDownloadError(e)
      }
      const { createWorker, OEM } = await import('tesseract.js')
      try {
        return await createWorker('eng', OEM.LSTM_ONLY, {
          workerPath: base + 'worker.min.js',
          corePath: core,
          langPath: base,
          workerBlobURL: false,
          logger: (m) => onProgressRef?.(m.progress, m.status),
        })
      } catch (e) {
        // Tesseract reports a failed script load as a bare NetworkError string or event.
        if (String(e).includes('NetworkError') || String(e).includes('importScripts')) throw new OcrDownloadError(e)
        throw e
      }
    })().catch((e) => {
      workerPromise = undefined
      throw e
    })
  }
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
