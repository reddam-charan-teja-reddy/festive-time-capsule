import { Copy, Maximize2, X } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { ModalDialog } from './ModalDialog.js';

export function QrCodeCard({
  inviteUrl,
  roomCode,
  hostSecretLink,
}: {
  inviteUrl: string;
  roomCode: string;
  hostSecretLink?: string | null;
}) {
  const [svgDataUrl, setSvgDataUrl] = useState<string>('');
  const [fullScreen, setFullScreen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    QRCode.toDataURL(inviteUrl, {
      margin: 2,
      width: 240,
      color: { dark: '#154e34', light: '#ffffff' },
    })
      .then(setSvgDataUrl)
      .catch(() => undefined);
  }, [inviteUrl]);

  const copyText = async (label: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopied(label);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied('failed');
    }
  };

  return (
    <div className="paper-card relative overflow-hidden rounded-3xl p-5 pt-6">
      <div className="ticking-bar" aria-hidden="true" />
      <div className="flex flex-col items-center gap-5 sm:flex-row">
        <div className="shrink-0 rounded-2xl border border-[#221d1a]/12 bg-white p-4 shadow-md">
          {svgDataUrl ? (
            <img src={svgDataUrl} alt="Capsule QR Code" className="h-36 w-36" />
          ) : (
            <div className="h-36 w-36 animate-pulse rounded bg-[#dce8f0]" />
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-3 text-center sm:text-left">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#c42336]">
              Admit One · Room Code
            </div>
            <div className="bodoni mt-0.5 text-3xl font-bold tracking-[0.18em] text-[#154e34] sm:text-4xl">
              {roomCode}
            </div>
          </div>

          <div className="flex flex-wrap justify-center gap-2.5 sm:justify-start">
            <button
              type="button"
              onClick={() => copyText('invite', inviteUrl)}
              className="btn-mash btn-cran px-4 text-xs"
            >
              <Copy className="h-4 w-4" />
              {copied === 'invite' ? 'Invite Copied!' : 'Copy Invite Link'}
            </button>
            <button
              type="button"
              onClick={() => setFullScreen(true)}
              className="btn-mash btn-ice px-4 text-xs"
            >
              <Maximize2 className="h-4 w-4" />
              Full-Screen QR
            </button>
          </div>

          {hostSecretLink && (
            <div className="rounded-2xl border border-[#d4a038]/50 bg-[#fdf6e4] p-3 text-xs text-[#221d1a]">
              <div className="font-bold text-[#7c5308]">
                Host Secret Link — keep private! Needed if you change phones.
              </div>
              <div className="mt-2 flex flex-wrap justify-center gap-2 sm:justify-start">
                <button
                  type="button"
                  onClick={() => copyText('host', hostSecretLink)}
                  className="btn-mash btn-spruce min-h-[44px] px-4 text-xs"
                >
                  {copied === 'host' ? 'Host Link Copied!' : 'Copy Host Secret Link'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <ModalDialog
        open={fullScreen}
        onClose={() => setFullScreen(false)}
        ariaLabel="Full-screen QR code"
        backdropClassName="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#154e34]/95 p-6 text-center text-[#f7f4ed]"
        className="relative flex w-full max-w-md flex-col items-center text-center outline-none"
      >
        <button
          type="button"
          onClick={() => setFullScreen(false)}
          aria-label="Close full-screen QR"
          className="fixed right-5 top-5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
        >
          <X className="h-6 w-6" />
        </button>
        <div className="rounded-3xl bg-white p-6 shadow-2xl">
          {svgDataUrl && (
            <img
              src={svgDataUrl}
              alt="Full-screen QR Code"
              className="h-64 w-64 sm:h-72 sm:w-72"
            />
          )}
        </div>
        <div className="bodoni mt-6 text-4xl font-bold tracking-[0.22em] text-[#f5d57d]">
          {roomCode}
        </div>
        <p className="mt-2 text-sm text-[#f7f4ed]/85">
          Scan with your phone camera or enter this code at home
        </p>
      </ModalDialog>
    </div>
  );
}
