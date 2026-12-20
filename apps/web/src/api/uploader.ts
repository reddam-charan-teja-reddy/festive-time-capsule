import {
  type MediaCategory,
  MULTIPART_PART_SIZE_BYTES,
  type UploadKind,
} from '@festive/shared';
import { api } from './client.js';

export interface PartRange {
  partNumber: number;
  start: number;
  end: number;
}

export function computePartRanges(
  sizeBytes: number,
  partSizeBytes = MULTIPART_PART_SIZE_BYTES,
): PartRange[] {
  const ranges: PartRange[] = [];
  let partNumber = 1;
  for (let start = 0; start < sizeBytes; start += partSizeBytes) {
    ranges.push({
      partNumber,
      start,
      end: Math.min(start + partSizeBytes, sizeBytes),
    });
    partNumber += 1;
  }
  return ranges;
}

export interface UploadProgressState {
  stage: 'PREPARING' | 'UPLOADING' | 'COMPLETING';
  percent: number;
  partIndex?: number;
  totalParts?: number;
  label: string;
}

function waitForOnline(signal: AbortSignal): Promise<void> {
  if (typeof navigator === 'undefined' || navigator.onLine) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const onOnline = () => {
      cleanup();
      resolve();
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Upload aborted', 'AbortError'));
    };
    const cleanup = () => {
      window.removeEventListener('online', onOnline);
      signal.removeEventListener('abort', onAbort);
    };
    window.addEventListener('online', onOnline);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function xhrPut(
  url: string,
  body: Blob,
  contentType: string | undefined,
  signal: AbortSignal,
  onProgress: (loaded: number) => void,
): Promise<string | null> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Upload aborted', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    if (contentType) {
      xhr.setRequestHeader('Content-Type', contentType);
    }

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException('Upload aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onProgress(ev.loaded);
      }
    };

    xhr.onload = () => {
      signal.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(xhr.getResponseHeader('ETag'));
      } else {
        const err = new Error(`S3 upload failed with HTTP ${xhr.status}`) as Error & {
          httpStatus?: number;
        };
        err.httpStatus = xhr.status;
        reject(err);
      }
    };

    xhr.onerror = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new Error('Network error during S3 upload'));
    };

    xhr.send(body);
  });
}

async function xhrPutWithRetry(
  url: string,
  body: Blob,
  contentType: string | undefined,
  signal: AbortSignal,
  onProgress: (loaded: number) => void,
): Promise<string | null> {
  const backoffs = [1000, 2000, 4000, 8000];
  let lastErr: unknown;
  for (let attempt = 0; attempt <= backoffs.length; attempt += 1) {
    await waitForOnline(signal);
    try {
      return await xhrPut(url, body, contentType, signal, onProgress);
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError' || signal.aborted) {
        throw err;
      }
      const httpStatus = (err as { httpStatus?: number }).httpStatus;
      if (
        typeof httpStatus === 'number' &&
        httpStatus >= 400 &&
        httpStatus < 500 &&
        httpStatus !== 408 &&
        httpStatus !== 429
      ) {
        throw err;
      }
      lastErr = err;
      if (attempt < backoffs.length) {
        await new Promise<void>((res, rej) => {
          const t = setTimeout(res, backoffs[attempt]!);
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(t);
              rej(new DOMException('Upload aborted', 'AbortError'));
            },
            { once: true },
          );
        });
      }
    }
  }
  throw lastErr;
}

export async function uploadMediaFile(
  capsuleId: string,
  params: {
    kind: UploadKind;
    targetId?: string;
    mediaCategory: MediaCategory;
    file: Blob;
    mimeType: string;
    filenameHint?: string;
  },
  options: {
    signal: AbortSignal;
    onProgress?: (state: UploadProgressState) => void;
  },
): Promise<{ uploadId: string; stagingKey: string }> {
  const { signal, onProgress } = options;
  if (params.file.size <= 0) {
    throw new Error('Cannot upload an empty (0-byte) file.');
  }
  onProgress?.({ stage: 'PREPARING', percent: 0, label: 'Preparing...' });

  const presign = await api.presignUpload(
    capsuleId,
    {
      kind: params.kind,
      ...(params.targetId ? { targetId: params.targetId } : {}),
      mediaCategory: params.mediaCategory,
      mimeType: params.mimeType,
      sizeBytes: params.file.size,
      ...(params.filenameHint ? { filenameHint: params.filenameHint } : {}),
    },
    signal,
  );

  try {
    if (presign.mode === 'SINGLE') {
      if (!presign.putUrl) {
        throw new Error('Missing single PUT presigned URL');
      }
      onProgress?.({ stage: 'UPLOADING', percent: 0, label: 'Uploading...' });
      await xhrPutWithRetry(
        presign.putUrl,
        params.file,
        params.mimeType,
        signal,
        (loaded) => {
          const pct = Math.min(99, Math.round((loaded / params.file.size) * 100));
          onProgress?.({ stage: 'UPLOADING', percent: pct, label: `Uploading (${pct}%)...` });
        },
      );
      onProgress?.({ stage: 'COMPLETING', percent: 100, label: 'Wrapping keepsake...' });
      return { uploadId: presign.uploadId, stagingKey: presign.stagingKey };
    }

    const partUrls = presign.partUrls ?? [];
    const partSize = presign.partSizeBytes ?? MULTIPART_PART_SIZE_BYTES;
    const ranges = computePartRanges(params.file.size, partSize);
    if (ranges.length !== partUrls.length) {
      throw new Error('Part count mismatch from presign response');
    }

    const loadedByPart = new Array<number>(ranges.length).fill(0);
    const completedParts: Array<{ partNumber: number; eTag: string }> = [];
    let nextIdx = 0;
    const concurrency = Math.min(3, ranges.length);

    const runWorker = async () => {
      while (true) {
        const idx = nextIdx;
        nextIdx += 1;
        if (idx >= ranges.length) return;
        const range = ranges[idx]!;
        const urlEntry = partUrls.find((p) => p.partNumber === range.partNumber);
        if (!urlEntry) {
          throw new Error(`Missing presigned URL for part ${range.partNumber}`);
        }
        const slice = params.file.slice(range.start, range.end);
        const onPartProgress = (loaded: number) => {
          loadedByPart[idx] = loaded;
          const totalLoaded = loadedByPart.reduce((s, v) => s + v, 0);
          const pct = Math.min(98, Math.round((totalLoaded / params.file.size) * 100));
          onProgress?.({
            stage: 'UPLOADING',
            percent: pct,
            partIndex: completedParts.length + 1,
            totalParts: ranges.length,
            label: `Uploading part ${Math.min(ranges.length, completedParts.length + 1)}/${ranges.length}...`,
          });
        };

        let eTag: string | null = null;
        try {
          eTag = await xhrPutWithRetry(
            urlEntry.url,
            slice,
            undefined,
            signal,
            onPartProgress,
          );
        } catch (partErr) {
          if ((partErr as { httpStatus?: number }).httpStatus === 403 && !signal.aborted) {
            const refreshed = await api.getPartUrls(
              capsuleId,
              presign.uploadId,
              [range.partNumber],
              signal,
            );
            const freshUrl = refreshed.partUrls.find(
              (p) => p.partNumber === range.partNumber,
            )?.url;
            if (!freshUrl) {
              throw partErr;
            }
            eTag = await xhrPutWithRetry(
              freshUrl,
              slice,
              undefined,
              signal,
              onPartProgress,
            );
          } else {
            throw partErr;
          }
        }
        if (!eTag) {
          throw new Error(
            'S3 CORS ETag header missing on multipart part response',
          );
        }
        completedParts.push({ partNumber: range.partNumber, eTag });
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => runWorker()));

    onProgress?.({ stage: 'COMPLETING', percent: 99, label: 'Wrapping keepsake...' });
    await api.completeMultipart(
      capsuleId,
      presign.uploadId,
      { parts: completedParts },
      signal,
    );
    onProgress?.({ stage: 'COMPLETING', percent: 100, label: 'Wrapping keepsake...' });
    return { uploadId: presign.uploadId, stagingKey: presign.stagingKey };
  } catch (err) {
    await api.abortUpload(capsuleId, presign.uploadId).catch(() => undefined);
    throw err;
  }
}
