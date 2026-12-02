<p align="center"><img src="docs/logo.png" alt="HomeVault" width="560"></p>

# HomeVault

A secure, private, offline-first web app (PWA) for cataloguing everything you own. Your data stays on your device.

## Features

- **Items** with name, category, location, condition, quantity, price, purchase date, serial number, UPC, notes and photos.
- **User-defined categories** with their own attributes (text, number, date, yes/no, choice list, link). For example, "Electronics" can have *Model* and *Warranty until*.
- **Custom attributes** on any item, for one-off fields.
- **Photos**: take them with the camera or pick them from the gallery. They are downscaled and stored on the device.
- **Text recognition (OCR)**: tap **Aa** on a photo, or **Scan a label**, to read the text in it. Likely serial numbers, model numbers, UPCs and prices are offered as one-tap suggestions, and you can send any recognized line to a field. This runs on the device with [Tesseract.js](https://github.com/naptha/tesseract.js), so photos never leave the phone.
- **Barcode scanning** into the UPC and serial number fields, on browsers that support the `BarcodeDetector` API (Chrome on Android, for example).
- **Search, filter and sort** by category, location, price and recency, with a running total value.
- **Works offline**: a service worker caches the app, and all data lives in IndexedDB on the device.
- **Backup and restore** as JSON (photos included), with merge or replace. **CSV export** for spreadsheets.
- Light and dark themes, and installable to the home screen on iOS and Android.

## Data & privacy

Everything is stored locally in your browser (IndexedDB). There is no server and no account. Because of that:

- **Export a backup regularly** (Settings → Export backup), especially before clearing browser data or switching phones.
- In Settings, tap *Ask browser to keep data permanently* so the browser won't evict it under storage pressure.
- The text-recognition engine (~7 MB) downloads the first time it is used. Use Settings → *Prepare for offline use* while online.

## Development

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (Vitest + fake-indexeddb)
npm run build      # production build in dist/
npm run preview    # serve the production build (service worker active)
```

`npm run dev` and `npm run build` copy the Tesseract worker, WASM core and English language data from `node_modules` into `public/ocr/`, which is git-ignored. That way OCR is served from the app's own origin and works offline.

### Stack

React 19 + TypeScript + Vite, [Dexie](https://dexie.org) (IndexedDB), React Router (hash routing, so it works on any static host), `vite-plugin-pwa` (Workbox) and Tesseract.js.

### Layout

```
src/
  lib/db.ts          data model + Dexie schema
  lib/backup.ts      JSON backup/restore, CSV export
  lib/ocr.ts         Tesseract worker + label-text heuristics
  lib/photos.ts      client-side image downscaling
  pages/             Items list/detail/form, Categories, Settings
  components/        attribute inputs, OCR panel, barcode scanner, etc.
```

## Deployment

`.github/workflows/deploy.yml` runs the tests, builds the app and publishes it to GitHub Pages on every push to `main`. One-time setup: in the repo, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.

The build uses relative paths, so `dist/` can be hosted on any static host.
