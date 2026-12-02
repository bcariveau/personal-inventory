import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api, engine } from '../lib/sync'
import * as vault from '../lib/sync/vault'
import { errorText, LocalDataChoice, NewPassphrase, passphraseOk, SignIn } from '../components/SyncForms'
import { useSyncStatus, useUser } from '../components/syncHooks'
import { HowItWorks } from './Sync'

export default function Join() {
  const [params] = useSearchParams()
  const inviteId = params.get('i') ?? ''
  const secret = params.get('s') ?? ''
  const nav = useNavigate()
  const user = useUser()
  const status = useSyncStatus()
  const [pp, setPp] = useState<[string, string]>(['', ''])
  const [keep, setKeep] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  if (!api || !engine) {
    return (
      <div className="page">
        <h1>Join a shared vault</h1>
        <p>This copy of HomeVault isn’t connected to a sync server, so it can’t join shared vaults.</p>
      </div>
    )
  }
  if (!inviteId || !secret) {
    return (
      <div className="page">
        <h1>Join a shared vault</h1>
        <p className="error">This invite link is incomplete. Ask for a new one, and make sure you copy the whole link.</p>
      </div>
    )
  }
  if (status.link) {
    return (
      <div className="page">
        <h1>Join a shared vault</h1>
        <p>This device is already connected to a shared vault. To join a different one, disconnect it first.</p>
        <Link className="button" to="/sync">
          Sync settings
        </Link>
      </div>
    )
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      await vault.acceptInvite(api!, engine!, inviteId, secret, pp[0], keep)
      engine!.start()
      nav('/sync', { replace: true }) // also drops the secret from the address bar
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page form">
      <h1>You’re invited</h1>
      <section className="card">
        <p>Someone invited you to their shared HomeVault inventory.</p>
        <HowItWorks />
      </section>
      {user === undefined ? null : user === null ? (
        <SignIn intro={<p className="muted small">First, sign in with your email. If you don’t have an account yet, this creates one.</p>} />
      ) : (
        <form className="card" onSubmit={submit}>
          <h2>Choose your passphrase</h2>
          <p className="muted small">
            Signed in as <strong>{user.email}</strong>. This passphrase unlocks the shared vault on your devices. It never leaves your device and can’t be reset,
            so pick one you’ll remember.
          </p>
          <NewPassphrase value={pp} onChange={setPp} />
          <LocalDataChoice keep={keep} onChange={setKeep} />
          {error && <p className="error">{error}</p>}
          <button className="primary block" disabled={busy || !passphraseOk(pp)}>
            {busy ? 'Joining…' : 'Join vault'}
          </button>
        </form>
      )}
    </div>
  )
}
