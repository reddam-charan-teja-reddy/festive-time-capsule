import { isValidRoomCode, normalizeRoomCode } from '@festive/shared';
import jsQR from 'jsqr';
import { Camera, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ModalDialog } from './ModalDialog.js';

export function parseScannedCapsuleTarget(raw: string):
  | { type: 'SLUG'; slug: string }
  | { type: 'CODE'; code: string }
  | null {
  const trimmed = raw.trim();
  const normalizedCode = normalizeRoomCode(trimmed);
  if (isValidRoomCode(normalizedCode)) {
    return { type: 'CODE', code: normalizedCode };
  }
  try {
    const url = new URL(trimmed);
    const match = url.pathname.match(/\/c\/([^/?#]+)/);
    if (match?.[1]) {
      return { type: 'SLUG', slug: match[1] };
    }
  } catch {
    const relMatch = trimmed.match(/\/c\/([^/?#]+)/);
    if (relMatch?.[1]) {
      return { type: 'SLUG', slug: relMatch[1] };
    }
  }
  return null;
}

export function QrScannerModal({
  open,
  onClose,
  onDetected,
}: {
  open: boolean;
  onClose: () => void;
  onDetected: (raw: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId: number | undefined;

    const start = async () => {
      try {
        setError(null);
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const BarcodeDet = (
          window as unknown as {
            BarcodeDetector?: new (opts?: { formats: string[] }) => {
              detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
            };
          }
        ).BarcodeDetector;
        const detector = BarcodeDet ? new BarcodeDet({ formats: ['qr_code'] }) : null;
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');

        const scanFrame = async () => {
          if (cancelled || !videoRef.current) return;
          const video = videoRef.current;
          if (video.readyState >= 2 && video.videoWidth > 0) {
            if (detector) {
              try {
                const codes = await detector.detect(video);
                if (codes[0]?.rawValue) {
                  onDetected(codes[0].rawValue);
                  return;
                }
              } catch {
                // Fall through to jsQR
              }
            }
            if (ctx) {
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const decoded = jsQR(imgData.data, imgData.width, imgData.height);
              if (decoded?.data) {
                onDetected(decoded.data);
                return;
              }
            }
          }
          rafId = requestAnimationFrame(() => {
            scanFrame().catch(() => undefined);
          });
        };
        rafId = requestAnimationFrame(() => {
          scanFrame().catch(() => undefined);
        });
      } catch {
        setError(
          'Camera permission denied or unavailable. Enter the 6-character room code manually instead!',
        );
      }
    };

    start();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKeyDown);
      if (rafId !== undefined) cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, onDetected, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Scan capsule QR code"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#221d1a]/65 p-4 backdrop-blur-sm"
    >
      <div className="paper-card relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl p-5 pt-7 shadow-2xl">
        <div className="ticking-bar" aria-hidden="true" />
        <div className="flex items-center justify-between">
          <h2 className="bodoni flex items-center gap-2 text-xl font-bold text-[#154e34]">
            <Camera className="h-5 w-5 text-[#c42336]" />
            Scan Capsule QR
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scanner"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full hover:bg-[#dce8f0]/60"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error ? (
          <div className="mt-4 rounded-2xl border border-[#d4a038]/50 bg-[#fdf6e4] p-4 text-sm text-[#221d1a]">
            {error}
          </div>
        ) : (
          <div className="mt-4 overflow-hidden rounded-2xl border border-[#221d1a]/15 bg-[#221d1a]">
            <video
              ref={videoRef}
              playsInline
              muted
              className="aspect-square w-full object-cover"
            />
          </div>
        )}
      </div>
    </div>
  );
}
