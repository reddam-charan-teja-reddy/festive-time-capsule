import { MULTIPART_PART_SIZE_BYTES, resolveDisplayName } from '@festive/shared';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiFetch } from '../src/api/client.js';
import { subscribeCapsuleEvents } from '../src/api/sse.js';
import { computePartRanges } from '../src/api/uploader.js';
import { formatInTimezone, formatTimeParts } from '../src/components/CountdownTimer.js';
import { isHeicFile, isInAppWebView } from '../src/media/imageProcessor.js';

describe('Media helpers & API client contracts', () => {
  it('detects WhatsApp/Instagram/Facebook in-app WebViews and normal browsers', () => {
    expect(
      isInAppWebView('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605.1.15 WhatsApp/24.20'),
    ).toBe(true);
    expect(isInAppWebView('Mozilla/5.0 Instagram 350.0.0.0')).toBe(true);
    expect(isInAppWebView('Mozilla/5.0 FBAN/FBIOS;FBAV/480.0')).toBe(true);
    expect(
      isInAppWebView('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Mobile/15E148 Safari/604.1'),
    ).toBe(false);
  });

  it('detects HEIC/HEIF images by extension or MIME type', () => {
    expect(isHeicFile(new File(['x'], 'IMG_1234.HEIC', { type: '' }))).toBe(true);
    expect(isHeicFile(new File(['x'], 'photo.heif', { type: 'image/heif' }))).toBe(true);
    expect(isHeicFile(new File(['x'], 'photo.jpg', { type: 'image/jpeg' }))).toBe(false);
  });

  it('slices >20 MB uploads into 5 MB part ranges', () => {
    const size = 21 * 1024 * 1024 + 123;
    const ranges = computePartRanges(size, MULTIPART_PART_SIZE_BYTES);
    expect(ranges).toHaveLength(5);
    expect(ranges[0]).toEqual({ partNumber: 1, start: 0, end: 5 * 1024 * 1024 });
    expect(ranges[4]).toEqual({ partNumber: 5, start: 20 * 1024 * 1024, end: size });
  });

  it('attaches X-Capsule-Client: 1 and credentials: include and preserves structured ApiClientError', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: 'PIN_LOCKED',
          message: 'Locked for 15 min',
          details: { retryAfterSec: 900 },
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      apiFetch('/api/capsules/cap-1/reclaim', {
        method: 'POST',
        body: { memberId: 'm1', pin: '1234' },
      }),
    ).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 429,
      code: 'PIN_LOCKED',
      details: { retryAfterSec: 900 },
    } satisfies Partial<ApiClientError>);

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/capsules/cap-1/reclaim',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: expect.objectContaining({
          'X-Capsule-Client': '1',
          'Content-Type': 'application/json',
        }),
      }),
    );

    vi.unstubAllGlobals();
  });

  it('resolves personal aliases consistently across views', () => {
    expect(
      resolveDisplayName('m1', { m1: 'Bua Ji' }, [{ memberId: 'm1', displayName: 'Sunita' }]),
    ).toBe('Bua Ji');
  });

  it('handles non-JSON 502 gateway errors cleanly via ApiClientError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('<html>502 Bad Gateway</html>', { status: 502 })),
    );
    await expect(apiFetch('/api/health')).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 502,
      code: 'VALIDATION_ERROR',
    });
    vi.unstubAllGlobals();
  });

  it('formats countdown time parts and DST/multi-timezone dates accurately', () => {
    expect(formatTimeParts((2 * 86400 + 3 * 3600 + 4 * 60 + 5) * 1000)).toEqual({
      days: 2,
      hours: '03',
      minutes: '04',
      seconds: '05',
    });
    const epoch = Date.parse('2026-12-31T18:30:00Z');
    const kolkata = formatInTimezone(epoch, 'Asia/Kolkata');
    const la = formatInTimezone(epoch, 'America/Los_Angeles');
    expect(kolkata).toContain('2027');
    expect(la).toContain('2026');
  });

  it('calls onResync when SSE reconnects after a drop and falls back cleanly after 3 drops', () => {
    const instances: Array<{
      onopen: (() => void) | null;
      onerror: (() => void) | null;
      addEventListener: ReturnType<typeof vi.fn>;
      close: ReturnType<typeof vi.fn>;
    }> = [];
    vi.stubGlobal(
      'EventSource',
      vi.fn().mockImplementation(function (this: any) {
        this.onopen = null;
        this.onerror = null;
        this.addEventListener = vi.fn();
        this.close = vi.fn();
        instances.push(this);
      }),
    );

    const onStatusChange = vi.fn();
    const onResync = vi.fn();
    const stop = subscribeCapsuleEvents('cap-sse-1', {
      onStatusChange,
      onEvent: vi.fn(),
      onResync,
    });

    const es = instances[0]!;
    es.onopen?.();
    expect(onResync).not.toHaveBeenCalled();

    // Drop once then reconnect -> must trigger onResync
    es.onerror?.();
    es.onopen?.();
    expect(onResync).toHaveBeenCalledTimes(1);

    // Three consecutive drops -> closes ES and switches to POLLING
    es.onerror?.();
    es.onerror?.();
    es.onerror?.();
    expect(es.close).toHaveBeenCalled();
    expect(onStatusChange).toHaveBeenCalledWith('POLLING');

    stop();
    vi.unstubAllGlobals();
  });
});
