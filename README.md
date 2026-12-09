<p align="center"><img src="docs/logo.png" alt="HomeVault" width="560"></p>

# HomeVault

A secure, private, offline-first web app (PWA) for cataloguing everything you own. Your data stays on your device, and you can optionally sync and share it with **end-to-end encryption**.

## Features

- **Items** with name, category, location, condition, quantity, price, purchase date, serial number, UPC, notes and photos.
- **User-defined categories** with their own attributes: text, number, dollars, date, yes/no, choice list, link, **photo** (e.g. a receipt) and **text from photo** (scan a label or document, then correct it by hand if needed). For example, "Electronics" can have *Model* and *Warranty until*.
- **Custom attributes** on any item, for one-off fields, with the same types (except yes/no and choice list).
- **Suggestions from what you've used before**: photo tags and custom field names offer a dropdown of your most-used ones, and catch near-duplicates ("serial no" vs "Serial number", "Warrenty" vs "Warranty"). You can always type a new one.
- **Per-unit details**: when you own several of something, tick the details that differ between them (serial number, price, location, any category or custom attribute) and each unit gets its own values; everything else stays shared. Photos can be per unit too. Serial-number-like details are suggested. Add more units later by raising the count and filling in just the new ones. CSV export writes one row per unit.
- **Photos**: on phones, **Take photo** opens the phone's camera app; on computers with a webcam it opens an in-app camera. You can also pick existing images. Photos are downscaled and stored on the device. Tap ✎ on a photo to **crop, rotate or straighten** it. **Tag** photos with what they show ("serial label", "receipt"); search finds items by their photo tags. Star a photo to make it the **featured** one: it leads the item's photo carousel and its list thumbnail.
- **Photo carousel and full-screen viewer**: the item page shows one photo at a time, with swipe and a thumbnail strip. Tap a photo (including unit and attribute photos) to open it full screen, then pinch, double-tap or scroll to zoom, drag to pan, and swipe between photos. **‹ Back**, Esc or the phone's Back button closes it.
- **Text recognition (OCR)**: tap **Aa** on a photo, or **Scan a label**, to read the text in it. Likely serial numbers, model numbers, UPCs and prices are offered as one-tap suggestions, and you can send any recognized line to a field. If a label was photographed sideways or from a distance, use **Crop & rotate** in the reader to turn it upright and read it again. This runs on the device with [Tesseract.js](https://github.com/naptha/tesseract.js), so photos never leave the phone.
- **Barcode scanning** into the UPC and serial number fields, on browsers that support the `BarcodeDetector` API (Chrome on Android, for example).
- **Search, filter and sort** by category, location, price and recency, with a running total value.
- **Works offline**: a service worker caches the app, and all data lives in IndexedDB on the device.
- **Backup and restore** as JSON (photos included), with merge or replace. **CSV export** for spreadsheets.
- **Sync & sharing (optional)**: share one inventory across your devices and with people you invite. Everything is encrypted on the device before upload, each person unlocks it with their own passphrase, and it keeps working offline. See **[docs/SHARING.md](docs/SHARING.md)** for how it works and the 10-minute setup.
- Light and dark themes, and installable to the home screen on iOS and Android.

## Data & privacy

By default, everything is stored locally in your browser (IndexedDB), with no server and no account. If you turn on [sync & sharing](docs/SHARING.md), an encrypted copy is also kept in your own Supabase project. Either way:

- **Export a backup regularly** (Settings → Export backup), especially before clearing browser data or switching phones.
- In Settings, tap *Ask browser to keep data permanently* so the browser won't evict it under storage pressure.
- The text-recognition engine (~7 MB) downloads the first time it is used. Use Settings → *Prepare for offline use* while online.

## Development

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (Vitest + fake-indexeddb), incl. encryption & two-device sync
PGHOST=localhost PGUSER=postgres supabase/tests/run.sh   # server security (RLS) tests against a local Postgres
npm run build      # production build in dist/
npm run preview    # serve the production build (service worker active)
```

`npm run dev` and `npm run build` copy the Tesseract worker, WASM core and English language data from `node_modules` into `public/ocr/`, which is git-ignored. That way OCR is served from the app's own origin and works offline.

### Stack

React 19 + TypeScript + Vite, [Dexie](https://dexie.org) (IndexedDB), React Router (hash routing, so it works on any static host), `vite-plugin-pwa` (Workbox) and Tesseract.js. Sync uses Supabase (auth, Postgres, storage) with all encryption done on the device via the Web Crypto API.

### Layout

```
src/
  lib/db.ts          data model + Dexie schema
  lib/backup.ts      JSON backup/restore, CSV export
  lib/ocr.ts         Tesseract worker + label-text heuristics
  lib/photos.ts      client-side image downscaling
  lib/crypto.ts      end-to-end encryption (vault key, passphrase wrapping, recovery key)
  lib/sync/          sync engine, vault operations, Supabase client
supabase/
  schema.sql         tables, row-level security and functions (run once in Supabase)
  tests/             security tests for the schema
  pages/             Items list/detail/form, Categories, Settings
  components/        attribute inputs, OCR panel, barcode scanner, etc.
```

## Deployment

`.github/workflows/deploy.yml` runs the tests, builds the app and publishes it to GitHub Pages on every push to `main`. One-time setup: in the repo, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.

The build uses relative paths, so `dist/` can be hosted on any static host.
