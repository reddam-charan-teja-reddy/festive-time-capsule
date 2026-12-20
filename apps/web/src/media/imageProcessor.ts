import { MAX_PHOTO_BYTES } from '@festive/shared';

export function isInAppWebView(ua: string = typeof navigator !== 'undefined' ? navigator.userAgent : ''): boolean {
  return /WhatsApp|Instagram|FBAN|FBAV/i.test(ua);
}

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);

export function isHeicFile(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  return (
    mime === 'image/heic' ||
    mime === 'image/heif' ||
    name.endsWith('.heic') ||
    name.endsWith('.heif')
  );
}

export async function detectHeicByMagicBytes(blob: Blob): Promise<boolean> {
  if (typeof blob.slice !== 'function' || blob.size < 12) {
    return false;
  }
  const buf = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  if (
    buf.length < 12 ||
    buf[4] !== 0x66 || // f
    buf[5] !== 0x74 || // t
    buf[6] !== 0x79 || // y
    buf[7] !== 0x70 // p
  ) {
    return false;
  }
  const brand = String.fromCharCode(buf[8]!, buf[9]!, buf[10]!, buf[11]!);
  return HEIC_BRANDS.has(brand);
}

export async function processPhotoFile(
  file: File,
  signal?: AbortSignal,
): Promise<{
  blob: Blob;
  mimeType: 'image/jpeg' | 'image/webp' | 'image/png';
  filename: string;
}> {
  if (signal?.aborted) {
    throw new DOMException('Photo processing aborted', 'AbortError');
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, {
      imageOrientation: 'from-image',
    });
  } catch (nativeErr) {
    const shouldConvertHeic = isHeicFile(file) || (await detectHeicByMagicBytes(file));
    if (!shouldConvertHeic) {
      throw nativeErr;
    }
    let convertedBlob: Blob;
    try {
      const heicMod = await import('heic2any');
      const convert = heicMod.default;
      const converted = await convert({
        blob: file,
        toType: 'image/jpeg',
        quality: 0.88,
      });
      const first = Array.isArray(converted) ? converted[0] : converted;
      if (!first) {
        throw new Error('Empty HEIC conversion result');
      }
      convertedBlob = first;
    } catch {
      throw new Error(
        `Could not decode HEIC image "${file.name}". Please convert it to JPEG/PNG or take a screenshot and retry.`,
      );
    }
    if (signal?.aborted) {
      throw new DOMException('Photo processing aborted', 'AbortError');
    }
    bitmap = await createImageBitmap(convertedBlob, {
      imageOrientation: 'from-image',
    });
  }

  if (signal?.aborted) {
    bitmap.close();
    throw new DOMException('Photo processing aborted', 'AbortError');
  }

  let tempCanvas: HTMLCanvasElement | null = null;
  try {
    const maxEdge = 2048;
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const targetMime: 'image/jpeg' | 'image/webp' =
      file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';

    let outBlob: Blob;
    if (typeof OffscreenCanvas !== 'undefined') {
      const offscreen = new OffscreenCanvas(width, height);
      const ctx = offscreen.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas 2D context unavailable');
      }
      ctx.drawImage(bitmap, 0, 0, width, height);
      outBlob = await offscreen.convertToBlob({ type: targetMime, quality: 0.85 });
    } else {
      tempCanvas = document.createElement('canvas');
      tempCanvas.width = width;
      tempCanvas.height = height;
      const ctx = tempCanvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas 2D context unavailable');
      }
      ctx.drawImage(bitmap, 0, 0, width, height);
      const canvasEl = tempCanvas;
      outBlob = await new Promise<Blob>((resolve, reject) => {
        canvasEl.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Image encoding failed'))),
          targetMime,
          0.85,
        );
      });
    }

    if (outBlob.size > MAX_PHOTO_BYTES) {
      throw new Error('Compressed image still exceeds 20 MB limit');
    }

    const actualMime: 'image/jpeg' | 'image/webp' | 'image/png' =
      outBlob.type === 'image/webp'
        ? 'image/webp'
        : outBlob.type === 'image/png'
          ? 'image/png'
          : 'image/jpeg';
    const ext =
      actualMime === 'image/webp' ? 'webp' : actualMime === 'image/png' ? 'png' : 'jpg';
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
    return {
      blob: outBlob,
      mimeType: actualMime,
      filename: `${baseName}.${ext}`,
    };
  } finally {
    if (tempCanvas) {
      tempCanvas.width = 0;
      tempCanvas.height = 0;
    }
    bitmap.close();
  }
}

export async function processPhotoBatch(
  files: File[],
  signal?: AbortSignal,
): Promise<Array<{ blob: Blob; mimeType: 'image/jpeg' | 'image/webp' | 'image/png'; filename: string }>> {
  const results: Array<{
    blob: Blob;
    mimeType: 'image/jpeg' | 'image/webp' | 'image/png';
    filename: string;
  }> = new Array(files.length);
  let nextIdx = 0;
  const concurrency = Math.min(2, files.length);

  const worker = async () => {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Photo processing aborted', 'AbortError');
      }
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= files.length) return;
      results[idx] = await processPhotoFile(files[idx]!, signal);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return results;
}
