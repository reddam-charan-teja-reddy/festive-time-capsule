import { Download } from 'lucide-react';
import { useState } from 'react';

export function MediaPlayerWithFallback({
  url,
  mimeType,
  projectorMode = false,
  onPlayStateChange,
}: {
  url: string;
  mimeType: string;
  projectorMode?: boolean;
  onPlayStateChange?: (playing: boolean) => void;
}) {
  const [decodeError, setDecodeError] = useState(false);

  if (mimeType.startsWith('image/')) {
    return (
      <img
        src={url}
        alt="Capsule memory"
        className={`${projectorMode ? 'max-h-[70vh]' : 'max-h-96'} w-full rounded-xl bg-[#dce8f0]/30 object-contain`}
        loading="lazy"
      />
    );
  }

  if (decodeError) {
    return (
      <a
        href={url}
        download
        target="_blank"
        rel="noreferrer"
        className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#d4a038]/50 bg-[#fdf6e4] px-4 py-3 text-sm font-semibold text-[#221d1a] hover:bg-[#f6e8c6]"
      >
        <Download className="h-4 w-4 text-[#c42336]" />
        Tap to download &amp; play in your device player
      </a>
    );
  }

  if (mimeType.startsWith('audio/')) {
    return (
      <audio
        controls
        preload="metadata"
        src={url}
        className="w-full"
        onPlay={() => onPlayStateChange?.(true)}
        onPause={() => onPlayStateChange?.(false)}
        onEnded={() => onPlayStateChange?.(false)}
        onError={() => {
          onPlayStateChange?.(false);
          setDecodeError(true);
        }}
      />
    );
  }

  return (
    <video
      controls
      playsInline
      preload="metadata"
      src={url}
      className={`${projectorMode ? 'max-h-[70vh]' : 'max-h-96'} w-full rounded-xl bg-[#221d1a]`}
      onPlay={() => onPlayStateChange?.(true)}
      onPause={() => onPlayStateChange?.(false)}
      onEnded={() => onPlayStateChange?.(false)}
      onError={() => {
        onPlayStateChange?.(false);
        setDecodeError(true);
      }}
    />
  );
}
