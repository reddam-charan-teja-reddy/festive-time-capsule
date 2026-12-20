export const VIDEO_MIME_PRIORITY = [
  'video/mp4;codecs=avc1,mp4a',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
] as const;

export const AUDIO_MIME_PRIORITY = [
  'audio/mp4',
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
] as const;

export const RECORDING_LIMITS = {
  maxDurationMs: 600_000,
  warnDurationMs: 540_000,
  maxVideoBytes: 240 * 1024 * 1024,
  maxAudioBytes: 38 * 1024 * 1024,
  videoBitsPerSecond: 1_600_000,
  audioBitsPerSecond: 64_000,
} as const;

export function selectRecorderMimeType(
  kind: 'video' | 'audio',
  isTypeSupported: (mime: string) => boolean = (m) =>
    typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
): string | undefined {
  const candidates = kind === 'video' ? VIDEO_MIME_PRIORITY : AUDIO_MIME_PRIORITY;
  for (const mime of candidates) {
    if (isTypeSupported(mime)) {
      return mime;
    }
  }
  return undefined;
}

export function stripCodecsFromMime(mime: string): string {
  const idx = mime.indexOf(';');
  return (idx >= 0 ? mime.slice(0, idx) : mime).trim().toLowerCase();
}

export function getMediaConstraints(
  kind: 'video' | 'audio',
  facingMode: 'user' | 'environment' = 'user',
): MediaStreamConstraints {
  if (kind === 'audio') {
    return { audio: true, video: false };
  }
  return {
    video: {
      width: { ideal: 1280, max: 1280 },
      height: { ideal: 720, max: 720 },
      frameRate: { ideal: 24, max: 30 },
      facingMode,
    },
    audio: true,
  };
}
