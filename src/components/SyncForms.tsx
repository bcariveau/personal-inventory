import { useLiveQuery } from 'dexie-react-hooks'
import { useState, type FormEvent, type ReactNode } from 'react'
import { download } from '../lib/backup'
import { db } from '../lib/db'
import { api } from '../lib/sync'
import { MIN_PASSPHRASE } from '../lib/sync/vault'

export function errorText(e: unknown) {
  return e instanceof Error ? e.message : String(e)
}

/** Email + one-time code sign-in. No account password exists. */
export function SignIn({ intro }: { intro?: ReactNode }) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const send = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      await api!.sendCode(email.trim())
      setSent(true)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }
  const verify = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      await api!.verifyCode(email.trim(), code.replace(/\s/g, ''))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card">
      <h2>Sign in</h2>
      {intro}
      {!sent ? (
        <form onSubmit={send}>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <button className="primary block" disabled={busy || !email.includes('@')}>
            {busy ? 'Sending…' : 'Email me a sign-in code'}
          </button>
        </form>
      ) : (
        <form onSubmit={verify}>
          <p className="muted">
            We sent a code to <strong>{email}</strong>.
          </p>
          <div className="field">
            <label htmlFor="code">Sign-in code</label>
            <input
              id="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]{6,12}"
              required
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
          <div className="actions">
            <button type="button" onClick={() => setSent(false)}>
              Change email
            </button>
            <button className="primary" disabled={busy || code.replace(/\s/g, '').length < 6}>
              {busy ? 'Checking…' : 'Sign in'}
            </button>
          </div>
        </form>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  )
}

/** New passphrase + confirmation, with guidance. */
export function NewPassphrase({ value, onChange, label = 'Vault passphrase' }: { value: [string, string]; onChange: (v: [string, string]) => void; label?: string }) {
  const [p1, p2] = value
  const [show, setShow] = useState(false)
  const tooShort = p1.length > 0 && p1.length < MIN_PASSPHRASE
  const mismatch = p2.length > 0 && p1 !== p2
  return (
    <>
      <div className="field">
        <label htmlFor="pp1">{label}</label>
        <input id="pp1" type={show ? 'text' : 'password'} autoComplete="new-password" value={p1} onChange={(e) => onChange([e.target.value, p2])} />
        <span className={`small ${tooShort ? 'error' : 'muted'}`}>
          At least {MIN_PASSPHRASE} characters. A few random words work well, like “maple-orbit-canyon-tulip”.
        </span>
      </div>
      <div className="field">
        <label htmlFor="pp2">Confirm passphrase</label>
        <input id="pp2" type={show ? 'text' : 'password'} autoComplete="new-password" value={p2} onChange={(e) => onChange([p1, e.target.value])} />
        {mismatch && <span className="small error">Passphrases don’t match.</span>}
      </div>
      <label className="check small">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show passphrase
      </label>
    </>
  )
}

export const passphraseOk = ([a, b]: [string, string]) => a.length >= MIN_PASSPHRASE && a === b

/** Lets the user decide what happens to data already on this device when joining a vault. */
export function LocalDataChoice({ keep, onChange }: { keep: boolean; onChange: (k: boolean) => void }) {
  const count = useLiveQuery(() => db.items.count(), [])
  if (!count) return null
  return (
    <fieldset className="choice">
      <legend>This device already has {count} item{count === 1 ? '' : 's'}</legend>
      <label className="check">
        <input type="radio" name="local" checked={keep} onChange={() => onChange(true)} />
        Add them to the shared vault
      </label>
      <label className="check">
        <input type="radio" name="local" checked={!keep} onChange={() => onChange(false)} />
        Remove them from this device and use the vault’s items
      </label>
    </fieldset>
  )
}

/** Shows the recovery key once, and requires the user to confirm they've saved it. */
export function RecoveryKeyPanel({ recoveryKey, onDone, doneLabel = 'Continue' }: { recoveryKey: string; onDone: () => void; doneLabel?: string }) {
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const kit = `HomeVault recovery key
======================

${recoveryKey}

Keep this somewhere safe and private (a password manager, or printed in a safe place).
It unlocks your shared vault if you forget your passphrase. Anyone with it can read
your vault's data, so never share it or store it with your passphrase.

Created ${new Date().toLocaleString()}
`
  return (
    <section className="card recovery">
      <h2>Save your recovery key</h2>
      <p>
        Your data is encrypted with a key that only you and the people you invite hold. <strong>Nobody can reset your passphrase</strong>, not even
        the server. If you forget it, this recovery key is the only way back in.
      </p>
      <code className="recovery-key">{recoveryKey}</code>
      <div className="actions wrap">
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard?.writeText(recoveryKey)
            setCopied(true)
          }}
        >
          {copied ? '✓ Copied' : 'Copy'}
        </button>
        <button type="button" onClick={() => download('homevault-recovery-key.txt', kit, 'text/plain')}>
          Download
        </button>
      </div>
      <label className="check">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        I’ve saved my recovery key somewhere safe
      </label>
      <button type="button" className="primary block" disabled={!saved} onClick={onDone}>
        {doneLabel}
      </button>
    </section>
  )
}
