import { Mic, Square, Trash2, Video } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  getMediaConstraints,
  RECORDING_LIMITS,
  selectRecorderMimeType,
  stripCodecsFromMime,
} from '../media/recorder.js';

export function MediaRecorderPanel({
  kind,
  onCaptured,
  onClear,
}: {
  kind: 'audio' | 'video';
  onCaptured: (blob: Blob, mimeType: string) => void;
  onClear: () => void;
}) {
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const totalBytesRef = useRef(0);
  const mimeRef = useRef<string>('video/webm');
  const isMountedRef = useRef(true);

  const cleanupMedia = () => {
    if (timerRef.current !== undefined) {
      clearInterval(timerRef.current);
      timerRef.current = undefined;
    }
    const rec = recorderRef.current;
    if (rec) {
      rec.ondataavailable = null;
      rec.onstop = null;
      if (rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          // Ignore stop race
        }
      }
      recorderRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    streamRef.current = null;
    wakeLockRef.current?.release().catch(() => undefined);
    wakeLockRef.current = null;
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      cleanupMedia();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    if (
      recording &&
      kind === 'video' &&
      previewVideoRef.current &&
      streamRef.current
    ) {
      previewVideoRef.current.srcObject = streamRef.current;
      previewVideoRef.current.play().catch(() => undefined);
    }
  }, [recording, kind]);

  useEffect(() => {
    if (!recording) return;
    const onVisibility = () => {
      if (
        document.visibilityState === 'hidden' &&
        recorderRef.current?.state === 'recording'
      ) {
        setWarning('App backgrounded — partial draft saved!');
        stopRecording();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [recording]);

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setRecording(false);
  };

  const startRecording = async () => {
    setError(null);
    setWarning(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia(
        getMediaConstraints(kind),
      );
      if (!isMountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      if (kind === 'video' && previewVideoRef.current) {
        previewVideoRef.current.srcObject = stream;
        await previewVideoRef.current.play().catch(() => undefined);
      }

      const navWithWake = navigator as unknown as {
        wakeLock?: {
          request: (
            type: 'screen',
          ) => Promise<{ release: () => Promise<void> }>;
        };
      };
      wakeLockRef.current =
        (await navWithWake.wakeLock?.request('screen').catch(() => null)) ??
        null;

      const selectedMime = selectRecorderMimeType(kind);
      mimeRef.current =
        selectedMime ?? (kind === 'video' ? 'video/webm' : 'audio/webm');

      const recorder = new MediaRecorder(stream, {
        ...(selectedMime ? { mimeType: selectedMime } : {}),
        ...(kind === 'video'
          ? { videoBitsPerSecond: RECORDING_LIMITS.videoBitsPerSecond }
          : { audioBitsPerSecond: RECORDING_LIMITS.audioBitsPerSecond }),
      });

      chunksRef.current = [];
      totalBytesRef.current = 0;
      const startedAt = Date.now();
      const maxBytes =
        kind === 'video'
          ? RECORDING_LIMITS.maxVideoBytes
          : RECORDING_LIMITS.maxAudioBytes;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          chunksRef.current.push(ev.data);
          totalBytesRef.current += ev.data.size;
          if (totalBytesRef.current >= maxBytes * 0.8) {
            setWarning('Approaching recording size limit — stopping soon.');
          }
          if (totalBytesRef.current >= maxBytes) {
            stopRecording();
          }
        }
      };

      recorder.onstop = () => {
        cleanupMedia();
        if (!isMountedRef.current) return;
        const rawMime = recorder.mimeType || mimeRef.current;
        const cleanMime = stripCodecsFromMime(rawMime);
        const finalBlob = new Blob(chunksRef.current, { type: cleanMime });
        if (finalBlob.size > 0) {
          const url = URL.createObjectURL(finalBlob);
          setPreviewUrl(url);
          onCaptured(finalBlob, cleanMime);
        }
      };

      for (const track of stream.getTracks()) {
        track.onended = () => {
          setWarning('Recording interrupted — partial draft saved!');
          stopRecording();
        };
      }

      recorderRef.current = recorder;
      recorder.start(1000);
      setRecording(true);
      setElapsedMs(0);

      timerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - startedAt;
        setElapsedMs(elapsed);
        if (elapsed >= RECORDING_LIMITS.warnDurationMs) {
          setWarning('Under 1 minute remaining (10:00 max)');
        }
        if (elapsed >= RECORDING_LIMITS.maxDurationMs) {
          stopRecording();
        }
      }, 500);
    } catch {
      setError(
        `Could not access ${kind === 'video' ? 'camera & microphone' : 'microphone'}. You can still upload a file below.`,
      );
      cleanupMedia();
    }
  };

  const mins = String(Math.floor(elapsedMs / 60_000)).padStart(2, '0');
  const secs = String(Math.floor((elapsedMs % 60_000) / 1000)).padStart(2, '0');

  return (
    <div className="space-y-3 rounded-2xl border border-[#221d1a]/12 bg-[#edf5f8] p-3.5">
      {kind === 'video' && recording && (
        <video
          ref={previewVideoRef}
          muted
          playsInline
          className="max-h-56 w-full rounded-xl bg-[#221d1a] object-cover"
        />
      )}

      {previewUrl && !recording && (
        <div className="space-y-2">
          {kind === 'video' ? (
            <video
              src={previewUrl}
              controls
              playsInline
              className="max-h-56 w-full rounded-xl bg-[#221d1a]"
            />
          ) : (
            <audio src={previewUrl} controls className="w-full" />
          )}
          <button
            type="button"
            onClick={() => {
              URL.revokeObjectURL(previewUrl);
              setPreviewUrl(null);
              onClear();
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#c42336]/25 bg-white px-3.5 text-xs font-semibold text-[#c42336] hover:bg-[#c42336]/10"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Discard recording
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {!recording ? (
          <button
            type="button"
            onClick={startRecording}
            className="btn-mash btn-cran px-4 text-xs"
          >
            {kind === 'video' ? (
              <Video className="h-4 w-4" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
            Record {kind === 'video' ? 'Video Wish' : 'Voice Note'} (up to 10m)
          </button>
        ) : (
          <button
            type="button"
            onClick={stopRecording}
            className="btn-mash btn-spruce px-4 text-xs"
          >
            <Square className="h-4 w-4 fill-current" />
            Stop ({mins}:{secs})
          </button>
        )}
      </div>

      {warning && (
        <p className="text-xs font-semibold text-[#9a6700]">{warning}</p>
      )}
      {error && <p className="text-xs font-semibold text-[#c42336]">{error}</p>}
    </div>
  );
}
