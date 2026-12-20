import { describe, expect, it } from 'vitest';
import {
  RECORDING_LIMITS,
  selectRecorderMimeType,
  stripCodecsFromMime,
} from '../src/media/recorder.js';

describe('Cross-browser MediaRecorder MIME selector & guardrails', () => {
  it('prefers mp4 on Safari/iOS before webm and strips ;codecs= for presign', () => {
    const safariSupports = (mime: string) =>
      mime === 'video/mp4;codecs=avc1,mp4a' ||
      mime === 'video/mp4' ||
      mime === 'audio/mp4';

    expect(selectRecorderMimeType('video', safariSupports)).toBe(
      'video/mp4;codecs=avc1,mp4a',
    );
    expect(selectRecorderMimeType('audio', safariSupports)).toBe('audio/mp4');
    expect(stripCodecsFromMime('video/mp4;codecs=avc1,mp4a')).toBe('video/mp4');
    expect(stripCodecsFromMime('audio/webm;codecs=opus')).toBe('audio/webm');
  });

  it('falls back to webm / ogg when mp4 is unsupported', () => {
    const chromeAudioOnlyWebm = (mime: string) =>
      mime === 'audio/webm;codecs=opus' ||
      mime === 'video/webm;codecs=vp9,opus';

    expect(selectRecorderMimeType('video', chromeAudioOnlyWebm)).toBe(
      'video/webm;codecs=vp9,opus',
    );
    expect(selectRecorderMimeType('audio', chromeAudioOnlyWebm)).toBe(
      'audio/webm;codecs=opus',
    );

    const oggOnly = (mime: string) => mime === 'audio/ogg;codecs=opus';
    expect(selectRecorderMimeType('audio', oggOnly)).toBe('audio/ogg;codecs=opus');
  });

  it('defines 720p bitrate & 10-min / byte auto-stop thresholds', () => {
    expect(RECORDING_LIMITS.maxDurationMs).toBe(600_000);
    expect(RECORDING_LIMITS.warnDurationMs).toBe(540_000);
    expect(RECORDING_LIMITS.maxVideoBytes).toBe(240 * 1024 * 1024);
    expect(RECORDING_LIMITS.maxAudioBytes).toBe(38 * 1024 * 1024);
    expect(RECORDING_LIMITS.videoBitsPerSecond).toBe(1_600_000);
    expect(RECORDING_LIMITS.audioBitsPerSecond).toBe(64_000);
  });
});
