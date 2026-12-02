import { useEffect, useRef, useState } from 'react'

// BarcodeDetector is available in Chromium-based browsers (incl. Chrome on Android).
interface DetectedBarcode {
  rawValue: string
}
interface BarcodeDetectorLike {
  detect(src: CanvasImageSource): Promise<DetectedBarcode[]>
}
declare global {
  interface Window {
    BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike
  }
}

export const canScanBarcodes = () => typeof window !== 'undefined' && 'BarcodeDetector' in window

export function BarcodeScanner({ onResult, onClose }: { onResult: (v: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState<string>()

  useEffect(() => {
    let stream: MediaStream | undefined
    let stopped = false
    let timer: number | undefined
    ;(async () => {
      try {
        const detector = new window.BarcodeDetector!()
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (stopped) return
        const video = videoRef.current!
        video.srcObject = stream
        await video.play()
        const tick = async () => {
          if (stopped) return
          try {
            const codes = await detector.detect(video)
            if (codes.length && codes[0].rawValue) {
              navigator.vibrate?.(50)
              onResult(codes[0].rawValue)
              return
            }
          } catch {
            /* frame not ready */
          }
          timer = window.setTimeout(tick, 200)
        }
        tick()
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Camera unavailable')
      }
    })()
    return () => {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [onResult])

  return (
    <div className="modal" role="dialog" aria-label="Scan barcode">
      <div className="modal-body scanner">
        {error ? <p className="error">{error}</p> : <video ref={videoRef} playsInline muted />}
        <p className="muted">Point the camera at a barcode</p>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  )
}
