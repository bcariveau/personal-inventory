import { useRegisterSW } from 'virtual:pwa-register/react'

export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW()
  if (!needRefresh) return null
  return (
    <div className="toast" role="status">
      A new version is available.
      <button className="primary" onClick={() => updateServiceWorker(true)}>
        Reload
      </button>
      <button onClick={() => setNeedRefresh(false)}>Later</button>
    </div>
  )
}
