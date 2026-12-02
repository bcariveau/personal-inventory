import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, engine } from '../lib/sync'
import type { Member, Membership } from '../lib/sync/types'
import * as vault from '../lib/sync/vault'
import { errorText, LocalDataChoice, NewPassphrase, passphraseOk, RecoveryKeyPanel, SignIn } from '../components/SyncForms'
import { timeAgo, useSyncStatus, useUser } from '../components/syncHooks'

const SETUP_DOC = 'https://github.com/bcariveau/personal-inventory/blob/main/docs/SHARING.md'

export function HowItWorks() {
  return (
    <ul className="bullets small">
      <li>Your items and photos are encrypted on this device before they’re uploaded. The server only stores scrambled data.</li>
      <li>Only people you invite can join, and each unlocks the vault with their own passphrase.</li>
      <li>Everything keeps working offline and syncs when you’re back online.</li>
    </ul>
  )
}

export default function Sync() {
  const user = useUser()
  const status = useSyncStatus()
  const [recovery, setRecovery] = useState<string>()

  if (!api || !engine) {
    return (
      <div className="page">
        <h1>Sync &amp; sharing</h1>
        <section className="card">
          <h2>Not set up yet</h2>
          <p>This copy of HomeVault isn’t connected to a sync server, so everything stays on this device only.</p>
          <HowItWorks />
          <p>
            <a href={SETUP_DOC} target="_blank" rel="noreferrer">
              How to set up sharing →
            </a>
          </p>
        </section>
      </div>
    )
  }

  return (
    <div className="page form">
      <h1>Sync &amp; sharing</h1>
      {recovery ? (
        <RecoveryKeyPanel recoveryKey={recovery} onDone={() => setRecovery(undefined)} />
      ) : status.link ? (
        <Connected />
      ) : user === undefined ? null : user === null ? (
        <>
          <section className="card">
            <h2>Share your inventory securely</h2>
            <HowItWorks />
          </section>
          <SignIn />
        </>
      ) : (
        <Disconnected email={user.email} onCreated={setRecovery} />
      )}
    </div>
  )
}

function Disconnected({ email, onCreated }: { email: string; onCreated: (rk: string) => void }) {
  const [vaults, setVaults] = useState<Membership[]>()
  const [error, setError] = useState<string>()
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    api!.myVaults().then(setVaults, (e) => setError(errorText(e)))
  }, [])

  return (
    <>
      <p className="muted small">
        Signed in as <strong>{email}</strong> ·{' '}
        <button type="button" className="link" onClick={() => api!.signOut()}>
          Sign out
        </button>
      </p>
      {error && <p className="error">{error}</p>}
      {vaults?.map((m) => <UnlockVault key={m.vaultId} m={m} />)}
      {vaults && (creating || vaults.length === 0 ? (
        <CreateVault onCreated={onCreated} onCancel={vaults.length ? () => setCreating(false) : undefined} />
      ) : (
        <button type="button" className="block" onClick={() => setCreating(true)}>
          Create a new shared vault
        </button>
      ))}
    </>
  )
}

function CreateVault({ onCreated, onCancel }: { onCreated: (rk: string) => void; onCancel?: () => void }) {
  const [pp, setPp] = useState<[string, string]>(['', ''])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      onCreated(await vault.createVault(api!, engine!, pp[0]))
      engine!.start()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="card" onSubmit={submit}>
      <h2>Create a shared vault</h2>
      <p className="muted small">
        Everything on this device will be encrypted and uploaded. Choose a passphrase you’ll remember. It never leaves your device, and it can’t be reset.
      </p>
      <NewPassphrase value={pp} onChange={setPp} />
      {error && <p className="error">{error}</p>}
      <div className="actions">
        {onCancel && (
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button className="primary" disabled={busy || !passphraseOk(pp)}>
          {busy ? 'Encrypting…' : 'Create vault'}
        </button>
      </div>
    </form>
  )
}

function UnlockVault({ m }: { m: Membership }) {
  const [mode, setMode] = useState<'passphrase' | 'recovery'>('passphrase')
  const [passphrase, setPassphrase] = useState('')
  const [rk, setRk] = useState('')
  const [pp, setPp] = useState<[string, string]>(['', ''])
  const [keep, setKeep] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      if (mode === 'passphrase') await vault.unlockVault(api!, engine!, m, passphrase, keep)
      else await vault.recoverVault(api!, engine!, m, rk, pp[0], keep)
      engine!.start()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>Unlock shared vault</h2>
      <p className="muted small">
        You’re {m.role === 'owner' ? 'the owner' : 'a member'} · joined {new Date(m.joinedAt).toLocaleDateString()}
      </p>
      {mode === 'passphrase' ? (
        <div className="field">
          <label htmlFor={`unlock-${m.vaultId}`}>Vault passphrase</label>
          <input id={`unlock-${m.vaultId}`} type="password" autoComplete="current-password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
        </div>
      ) : (
        <>
          <div className="field">
            <label htmlFor={`rk-${m.vaultId}`}>Recovery key</label>
            <textarea id={`rk-${m.vaultId}`} rows={3} autoCapitalize="characters" spellCheck={false} value={rk} onChange={(e) => setRk(e.target.value)} />
          </div>
          <NewPassphrase value={pp} onChange={setPp} label="New vault passphrase" />
        </>
      )}
      <LocalDataChoice keep={keep} onChange={setKeep} />
      {error && <p className="error">{error}</p>}
      <button className="primary block" disabled={busy || (mode === 'passphrase' ? !passphrase : !rk || !passphraseOk(pp))}>
        {busy ? 'Unlocking…' : 'Unlock'}
      </button>
      <button type="button" className="link" onClick={() => setMode(mode === 'passphrase' ? 'recovery' : 'passphrase')}>
        {mode === 'passphrase' ? 'Forgot your passphrase? Use your recovery key' : 'Use my passphrase instead'}
      </button>
    </form>
  )
}

function Connected() {
  const status = useSyncStatus()
  const link = status.link!
  const [members, setMembers] = useState<Member[]>()
  const [invite, setInvite] = useState<string>()
  const [showKey, setShowKey] = useState<string>()
  const [changing, setChanging] = useState(false)
  const [pp, setPp] = useState<[string, string]>(['', ''])
  const [msg, setMsg] = useState<string>()
  const [error, setError] = useState<string>()

  const loadMembers = useCallback(() => {
    api!.members(link.vaultId).then(setMembers, (e) => setError(errorText(e)))
  }, [link.vaultId])
  useEffect(loadMembers, [loadMembers])

  const run = async (fn: () => Promise<unknown>) => {
    setError(undefined)
    setMsg(undefined)
    try {
      await fn()
    } catch (e) {
      setError(errorText(e))
    }
  }

  const stateLabel = {
    off: 'Off',
    idle: `Up to date · synced ${timeAgo(status.lastSync)}`,
    syncing: 'Syncing…',
    offline: 'Offline. Changes will sync when you’re back online.',
    error: 'Sync problem',
  }[status.state]

  return (
    <>
      <section className="card">
        <h2>Status</h2>
        <p className={`sync-state ${status.state}`}>
          <span className="dot" aria-hidden /> {stateLabel}
        </p>
        {status.pending > 0 && <p className="muted small">{status.pending} change(s) waiting to upload</p>}
        {status.error && <p className="error small">{status.error}</p>}
        <p className="muted small">
          Signed in as <strong>{link.email}</strong> · {link.role === 'owner' ? 'owner' : 'member'}
        </p>
        <button type="button" className="block" disabled={status.state === 'syncing'} onClick={() => engine!.sync()}>
          Sync now
        </button>
      </section>

      <section className="card">
        <h2>Members</h2>
        <ul className="list members">
          {members?.map((m) => (
            <li key={m.userId} className="row">
              <div className="row-main">
                <strong>{m.email}</strong>
                <span className="muted small">
                  {m.role === 'owner' ? 'Owner' : 'Member'}
                  {m.userId === link.userId && ' · you'}
                </span>
              </div>
              {link.role === 'owner' && m.userId !== link.userId && (
                <button
                  type="button"
                  className="danger"
                  onClick={() =>
                    confirm(`Remove ${m.email}? They will lose access to the vault.`) &&
                    run(async () => {
                      await api!.removeMember(link.vaultId, m.userId)
                      loadMembers()
                    })
                  }
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
        {link.role === 'owner' &&
          (invite ? (
            <div className="invite">
              <p className="small">
                Send this link privately (for example in a text message). It works <strong>once</strong> and expires in 7 days. The person will sign in
                with their email and choose their own passphrase.
              </p>
              <input readOnly value={invite} onFocus={(e) => e.target.select()} aria-label="Invite link" />
              <div className="actions wrap">
                {'share' in navigator && (
                  <button type="button" className="primary" onClick={() => navigator.share({ title: 'Join my HomeVault', url: invite }).catch(() => {})}>
                    Share…
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard?.writeText(invite)
                    setMsg('Invite link copied.')
                  }}
                >
                  Copy link
                </button>
                <button type="button" onClick={() => setInvite(undefined)}>
                  Done
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="primary block" onClick={() => run(async () => setInvite(await vault.createInviteLink(api!, engine!, location.href)))}>
              Invite someone
            </button>
          ))}
      </section>

      <section className="card">
        <h2>Security</h2>
        {showKey ? (
          <>
            <code className="recovery-key">{showKey}</code>
            <button type="button" onClick={() => setShowKey(undefined)}>
              Hide
            </button>
          </>
        ) : (
          <button
            type="button"
            className="block"
            onClick={() => confirm('Show the recovery key on screen? Make sure nobody can see your screen.') && run(async () => setShowKey(await vault.getRecoveryKey(engine!)))}
          >
            Show recovery key
          </button>
        )}
        {changing ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              run(async () => {
                await vault.changePassphrase(api!, engine!, pp[0])
                setChanging(false)
                setPp(['', ''])
                setMsg('Passphrase changed. Use the new one on your other devices.')
              })
            }}
          >
            <NewPassphrase value={pp} onChange={setPp} label="New vault passphrase" />
            <div className="actions">
              <button type="button" onClick={() => setChanging(false)}>
                Cancel
              </button>
              <button className="primary" disabled={!passphraseOk(pp)}>
                Change passphrase
              </button>
            </div>
          </form>
        ) : (
          <button type="button" className="block" onClick={() => setChanging(true)}>
            Change my passphrase
          </button>
        )}
      </section>

      {msg && (
        <p className="success" role="status">
          {msg}
        </p>
      )}
      {error && <p className="error">{error}</p>}

      <section className="card">
        <h2>This device</h2>
        <p className="muted small">Disconnecting stops syncing on this device. The shared vault and other devices aren’t affected.</p>
        <div className="actions wrap">
          <button
            type="button"
            onClick={() =>
              confirm('Stop syncing on this device? Your items stay here, but changes won’t be shared.') &&
              run(async () => {
                await engine!.disconnect(false)
              })
            }
          >
            Disconnect, keep data here
          </button>
          <button
            type="button"
            className="danger"
            onClick={() =>
              confirm('Disconnect and erase all HomeVault data from this device? The shared vault keeps its copy.') &&
              run(async () => {
                await engine!.disconnect(true)
                await api!.signOut()
              })
            }
          >
            Disconnect &amp; erase this device
          </button>
          {link.role !== 'owner' && (
            <button
              type="button"
              className="danger"
              onClick={() =>
                confirm('Leave this shared vault? You’ll lose access until you’re invited again.') &&
                run(async () => {
                  await api!.removeMember(link.vaultId, link.userId)
                  await engine!.disconnect(false)
                })
              }
            >
              Leave vault
            </button>
          )}
        </div>
      </section>
      <p className="muted small">
        <Link to="/settings">Back to settings</Link>
      </p>
    </>
  )
}
