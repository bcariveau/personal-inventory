import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useSyncStatus } from '../components/syncHooks'
import { db } from '../lib/db'
import { download, exportBackup, exportCSV, importBackup } from '../lib/backup'
import { getCurrency, setCurrency } from '../lib/format'
import { getOcrWorker } from '../lib/ocr'

const CURRENCIES = ['USD', 'CAD', 'EUR', 'GBP', 'AUD', 'JPY', 'CHF', 'MXN', 'NZD', 'SEK', 'INR']

function bytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

export default function Settings() {
  const [currency, setCur] = useState(getCurrency())
  const [persisted, setPersisted] = useState<boolean>()
  const [estimate, setEstimate] = useState<StorageEstimate>()
  const [status, setStatus] = useState<string>()
  const [ocrState, setOcrState] = useState<string>()
  const sync = useSyncStatus()
  const counts = useLiveQuery(
    async () => ({ items: await db.items.count(), categories: await db.categories.count(), photos: await db.photos.count() }),
    [],
  )

  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted)
    navigator.storage?.estimate?.().then(setEstimate)
  }, [counts])

  const stamp = new Date().toISOString().slice(0, 10)

  const onImport = async (file: File | undefined, mode: 'merge' | 'replace') => {
    if (!file) return
    if (mode === 'replace' && !confirm('Replace ALL data on this device with the backup?')) return
    try {
      const r = await importBackup(JSON.parse(await file.text()), mode)
      setStatus(`Imported ${r.items} items, ${r.categories} categories, ${r.photos} photos.`)
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Import failed.')
    }
  }

  return (
    <div className="page form">
      <h1>Settings</h1>

      <Link to="/sync" className="card card-link">
        <div>
          <h2>Sync &amp; sharing</h2>
          <p className="muted small">
            {sync.link
              ? `Connected as ${sync.link.email}${sync.pending ? ` · ${sync.pending} waiting to sync` : ''}`
              : 'Share your inventory between devices and people, end-to-end encrypted.'}
          </p>
        </div>
        <span aria-hidden>›</span>
      </Link>

      <section className="card">
        <h2>Display</h2>
        <div className="field">
          <label htmlFor="currency">Currency</label>
          <select
            id="currency"
            value={currency}
            onChange={(e) => {
              setCurrency(e.target.value)
              setCur(e.target.value)
            }}
          >
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
      </section>

      <section className="card">
        <h2>Storage</h2>
        <p className="muted">
          {sync.link
            ? 'Your inventory is stored on this device and, encrypted, in your shared vault. A backup file is still a good idea.'
            : 'Your inventory lives only in this browser on this device. Export a backup regularly, and before clearing browser data.'}
        </p>
        {counts && (
          <p>
            {counts.items} items · {counts.categories} categories · {counts.photos} photos
            {estimate?.usage !== undefined && <> · {bytes(estimate.usage)} used</>}
          </p>
        )}
        {persisted === false && (
          <button onClick={async () => setPersisted(await navigator.storage.persist())}>Ask browser to keep data permanently</button>
        )}
        {persisted && <p className="muted small">✓ Browser will not evict this data automatically.</p>}
      </section>

      <section className="card">
        <h2>Text recognition</h2>
        <p className="muted">
          Reading text from photos runs entirely on this device. It downloads about 7 MB the first time it is used; do it now
          while online so it also works offline.
        </p>
        <button
          disabled={ocrState === 'loading'}
          onClick={async () => {
            setOcrState('loading')
            try {
              await getOcrWorker()
              setOcrState('ready')
            } catch {
              setOcrState('failed')
            }
          }}
        >
          {ocrState === 'loading' ? 'Downloading…' : 'Prepare for offline use'}
        </button>
        {ocrState === 'ready' && <p className="muted small">✓ Text recognition is ready.</p>}
        {ocrState === 'failed' && <p className="error">Couldn’t download. Check your connection and try again.</p>}
      </section>

      <section className="card">
        <h2>Backup &amp; export</h2>
        <div className="actions wrap">
          <button className="primary" onClick={async () => download(`homevault-backup-${stamp}.json`, JSON.stringify(await exportBackup()), 'application/json')}>
            Export backup (JSON)
          </button>
          <button onClick={async () => download(`homevault-${stamp}.csv`, await exportCSV(), 'text/csv')}>Export spreadsheet (CSV)</button>
        </div>
        <h3>Restore</h3>
        <div className="actions wrap">
          <label className="button">
            Import &amp; merge
            <input type="file" accept="application/json,.json" hidden onChange={(e) => onImport(e.target.files?.[0], 'merge').then(() => (e.target.value = ''))} />
          </label>
          <label className="button danger">
            Import &amp; replace all
            <input type="file" accept="application/json,.json" hidden onChange={(e) => onImport(e.target.files?.[0], 'replace').then(() => (e.target.value = ''))} />
          </label>
        </div>
        {status && <p role="status">{status}</p>}
      </section>
    </div>
  )
}
