// Copies the Tesseract.js worker, WASM core and English language data into public/ocr
// so text recognition is served from our own origin and works offline (no CDN).
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const out = join(import.meta.dirname, '..', 'public', 'ocr')
mkdirSync(out, { recursive: true })

const tess = dirname(require.resolve('tesseract.js/package.json'))
const core = dirname(require.resolve('tesseract.js-core/package.json'))
const eng = dirname(require.resolve('@tesseract.js-data/eng/package.json'))

copyFileSync(join(tess, 'dist', 'worker.min.js'), join(out, 'worker.min.js'))
// LSTM-only builds (the variant is chosen at runtime based on CPU SIMD support).
for (const f of ['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm']) {
  copyFileSync(join(core, `${f}.wasm.js`), join(out, `${f}.wasm.js`))
}
copyFileSync(join(eng, '4.0.0_best_int', 'eng.traineddata.gz'), join(out, 'eng.traineddata.gz'))
console.log('OCR assets copied to public/ocr')
