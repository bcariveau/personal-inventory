import { useEffect, useRef, useState } from 'react'
import { useObjectURL } from './hooks'

/**
 * How "Take photo" should work on this device.
 * - native: phones/tablets: hand off to the system camera app (best quality, focus, flash).
 * - webcam: desktops/laptops with a camera: in-app live preview via getUserMedia.
 * - none:   no camera available: only the file picker.
 */
export type CameraMode = 'native' | 'webcam' | 'none'

export function useCameraMode(): CameraMode {
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches
  const [mode, setMode] = useState<CameraMode>(coarse ? 'native' : 'none')
  useEffect(() => {
    if (coarse || !navigator.mediaDevices?.enumerateDevices) return
    navigator.mediaDevices
      .enumerateDevices()
      .then((d) => setMode(d.some((x) => x.kind === 'videoinput') ? 'webcam' : 'none'))
      .catch(() => setMode('none'))
  }, [coarse])
  return mode
}

interface Props {
  onCapture: (photo: Blob) => void
  onClose: () => void
  title?: string
}

export function CameraCapture({ onCapture, onClose, title = 'Take photo' }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [deviceId, setDeviceId] = useState<string>()
  const [error, setError] = useState<string>()
  const [ready, setReady] = useState(false)
  const [shot, setShot] = useState<Blob>()
  const shotUrl = useObjectURL(shot)

  useEffect(() => {
    let stream: MediaStream | undefined
    let cancelled = false
    setReady(false)
    navigator.mediaDevices
      .getUserMedia({
        video: deviceId
          ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
          : { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      })
      .then(async (s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop())
        stream = s
        const v = videoRef.current!
        v.srcObject = s
        await v.play().catch(() => {})
        setReady(true)
        setError(undefined)
        const all = await navigator.mediaDevices.enumerateDevices()
        if (!cancelled) setDevices(all.filter((d) => d.kind === 'videoinput'))
      })
      .catch((e: DOMException) => {
        if (cancelled) return
        setError(
          e.name === 'NotAllowedError'
            ? 'Camera access was blocked. Allow it in your browser’s site settings, or choose a file instead.'
            : e.name === 'NotFoundError'
              ? 'No camera was found.'
              : `Couldn’t start the camera (${e.message || e.name}).`,
        )
      })
    return () => {
      cancelled = true
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [deviceId])

  const capture = () => {
    const v = videoRef.current
    if (!v || !v.videoWidth) return
    const c = document.createElement('canvas')
    c.width = v.videoWidth
    c.height = v.videoHeight
    c.getContext('2d')!.drawImage(v, 0, 0)
    c.toBlob((b) => b && setShot(b), 'image/jpeg', 0.92)
  }

  const switchCamera = () => {
    if (devices.length < 2) return
    const cur = (videoRef.current?.srcObject as MediaStream | null)?.getVideoTracks()[0]?.getSettings().deviceId
    const i = devices.findIndex((d) => d.deviceId === cur)
    setDeviceId(devices[(i + 1) % devices.length].deviceId)
  }

  return (
    <div className="modal" role="dialog" aria-label={title}>
      <div className="modal-body camera">
        <div className="camera-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close camera" onClick={onClose}>
            ✕
          </button>
        </div>

        {error ? (
          <div className="camera-error">
            <p className="error">{error}</p>
            <label className="button primary">
              Choose a file
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) onCapture(f)
                }}
              />
            </label>
          </div>
        ) : (
          <div className="camera-stage">
            <video ref={videoRef} playsInline muted hidden={!!shot} />
            {shot && shotUrl && <img src={shotUrl} alt="Captured photo" />}
            {!ready && !shot && <p className="muted camera-wait">Starting camera…</p>}
          </div>
        )}

        {!error &&
          (shot ? (
            <div className="actions camera-actions">
              <button type="button" onClick={() => setShot(undefined)}>
                Retake
              </button>
              <button type="button" className="primary" onClick={() => onCapture(shot)}>
                Use photo
              </button>
            </div>
          ) : (
            <div className="actions camera-actions">
              {devices.length > 1 ? (
                <button type="button" onClick={switchCamera}>
                  Switch camera
                </button>
              ) : (
                <span />
              )}
              <button type="button" className="shutter" aria-label="Capture" disabled={!ready} onClick={capture} />
              <span />
            </div>
          ))}
      </div>
    </div>
  )
}
