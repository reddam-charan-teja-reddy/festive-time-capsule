import {
  ALLOWED_MIME_BY_KIND,
  type ContributionType,
  MAX_ACTIVE_STAGING_PER_MEMBER,
  MAX_PHOTOS_PER_DROP,
  type MediaCategory,
  type PrivateNoteAttachmentType,
  type RosterMemberStub,
} from '@festive/shared';
import { Camera, Lock, Mic, Sparkles, Upload, Video, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { uploadMediaFile, type UploadProgressState } from '../api/uploader.js';
import { processPhotoBatch } from '../media/imageProcessor.js';
import { triggerConfettiBurst } from './FestiveAtmosphere.js';
import { MediaRecorderPanel } from './MediaRecorderPanel.js';

const EXT_TO_MIME: Record<string, string> = {
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};

const MIME_ALIASES: Record<string, string> = {
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/mp3': 'audio/mpeg',
  'audio/x-wav': 'audio/wav',
  'video/x-m4v': 'video/mp4',
};

function resolveAndValidateMediaMime(
  category: MediaCategory,
  rawMime: string | undefined,
  filename: string | undefined,
): string {
  const cleanedRaw = rawMime?.split(';')[0]?.trim().toLowerCase() ?? '';
  let candidate = MIME_ALIASES[cleanedRaw] ?? cleanedRaw;
  if (!candidate && filename) {
    const ext = filename.split('.').pop()?.toLowerCase() ?? '';
    candidate = EXT_TO_MIME[ext] ?? '';
    if (category === 'VOICE' && candidate === 'video/webm') {
      candidate = 'audio/webm';
    }
  }
  const allowed: readonly string[] = ALLOWED_MIME_BY_KIND[category];
  if (!candidate || !allowed.includes(candidate)) {
    throw new Error(
      `Unsupported ${category.toLowerCase()} format (${candidate || 'unknown'}). Allowed: ${allowed.join(', ')}`,
    );
  }
  return candidate;
}

type ComposerTab = ContributionType | 'PRIVATE_NOTE';

export function KeepsakeComposer({
  capsuleId,
  allowedTypes,
  allowPrivateNotes,
  members,
  callerMemberId,
  resolveDisplayName,
  onSubmitted,
}: {
  capsuleId: string;
  allowedTypes: ContributionType[];
  allowPrivateNotes: boolean;
  members: RosterMemberStub[];
  callerMemberId: string;
  resolveDisplayName: (memberId: string) => string;
  onSubmitted: () => Promise<void>;
}) {
  const tabs: ComposerTab[] = [
    ...allowedTypes,
    ...(allowPrivateNotes ? (['PRIVATE_NOTE'] as const) : []),
  ];
  const [activeTab, setActiveTab] = useState<ComposerTab>(
    tabs[0] ?? 'PREDICTION',
  );
  const [text, setText] = useState('');
  const [targetName, setTargetName] = useState('');
  const [creditedName, setCreditedName] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [recordedBlob, setRecordedBlob] = useState<{
    blob: Blob;
    mimeType: string;
  } | null>(null);
  const [noteType, setNoteType] = useState<PrivateNoteAttachmentType>('TEXT');
  const [recipientIds, setRecipientIds] = useState<string[]>([]);
  const [recorderResetKey, setRecorderResetKey] = useState(0);
  const [keepVisibleToSender, setKeepVisibleToSender] = useState(true);
  const [progress, setProgress] = useState<UploadProgressState | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isSubmitting) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isSubmitting]);

  const effectiveMediaMode: ContributionType | PrivateNoteAttachmentType =
    activeTab === 'PRIVATE_NOTE' ? noteType : activeTab;

  const toggleRecipient = (id: string) => {
    setRecipientIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const resetForm = () => {
    setText('');
    setTargetName('');
    setCreditedName(''); // Always reset shared-device attribution after submit
    setFiles([]);
    setRecordedBlob(null);
    setRecorderResetKey((k) => k + 1);
    setProgress(null);
  };

  const cancelUpload = () => {
    abortRef.current?.abort();
    setIsSubmitting(false);
    setProgress(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const ac = new AbortController();
    abortRef.current = ac;
    setIsSubmitting(true);

    try {
      const kind = activeTab === 'PRIVATE_NOTE' ? 'NOTE' : 'ITEM';

      if (activeTab === 'PRIVATE_NOTE' && recipientIds.length === 0) {
        throw new Error('Select at least 1 recipient for your Private Note');
      }

      const abortBatch = async (ids: string[]) => {
        await Promise.allSettled(
          ids.map((id) =>
            api.abortUpload(capsuleId, id).catch(() => undefined),
          ),
        );
      };

      if (effectiveMediaMode === 'PHOTO_SET') {
        if (files.length === 0 || files.length > MAX_PHOTOS_PER_DROP) {
          throw new Error(`Select 1 to ${MAX_PHOTOS_PER_DROP} photos`);
        }
        setProgress({
          stage: 'PREPARING',
          percent: 5,
          label: 'Optimizing photos...',
        });
        const processed = await processPhotoBatch(files, ac.signal);

        let createdTargetId: string | null = null;
        for (
          let start = 0;
          start < processed.length;
          start += MAX_ACTIVE_STAGING_PER_MEMBER
        ) {
          const chunk = processed.slice(
            start,
            start + MAX_ACTIVE_STAGING_PER_MEMBER,
          );
          const chunkUploadIds: string[] = [];
          try {
            for (let j = 0; j < chunk.length; j += 1) {
              const globalIdx = start + j;
              const img = chunk[j]!;
              const uploaded = await uploadMediaFile(
                capsuleId,
                {
                  kind,
                  ...(createdTargetId ? { targetId: createdTargetId } : {}),
                  mediaCategory: 'PHOTO',
                  file: img.blob,
                  mimeType: img.mimeType,
                  filenameHint: img.filename,
                },
                {
                  signal: ac.signal,
                  onProgress: (p) =>
                    setProgress({
                      ...p,
                      label: `Photo ${globalIdx + 1}/${processed.length}: ${p.label}`,
                    }),
                },
              );
              chunkUploadIds.push(uploaded.uploadId);
            }

            if (createdTargetId === null) {
              if (activeTab === 'PRIVATE_NOTE') {
                const res = await api.createPrivateNote(
                  capsuleId,
                  {
                    recipientMemberIds: recipientIds,
                    keepVisibleToSender,
                    attachmentType: 'PHOTO_SET',
                    ...(text.trim() ? { text: text.trim() } : {}),
                    uploadIds: chunkUploadIds,
                  },
                  ac.signal,
                );
                createdTargetId = res.noteId;
              } else {
                const res = await api.createItem(
                  capsuleId,
                  {
                    type: activeTab,
                    ...(text.trim() ? { text: text.trim() } : {}),
                    ...(targetName.trim()
                      ? { targetName: targetName.trim() }
                      : {}),
                    ...(creditedName.trim()
                      ? { creditedName: creditedName.trim() }
                      : {}),
                    uploadIds: chunkUploadIds,
                  },
                  ac.signal,
                );
                createdTargetId = res.item.itemId;
              }
            } else if (activeTab === 'PRIVATE_NOTE') {
              await api.patchPrivateNote(
                capsuleId,
                createdTargetId,
                {
                  addUploadIds: chunkUploadIds,
                },
                ac.signal,
              );
            } else {
              await api.patchItem(
                capsuleId,
                createdTargetId,
                {
                  addUploadIds: chunkUploadIds,
                },
                ac.signal,
              );
            }
          } catch (batchErr) {
            await abortBatch(chunkUploadIds);
            if (
              createdTargetId !== null &&
              (batchErr as { name?: string }).name !== 'AbortError'
            ) {
              await onSubmitted().catch(() => undefined);
              throw new Error(
                `Saved first ${start} photo(s), but photo batch failed: ${(batchErr as Error).message}. You can finish editing or delete it under My Drops.`,
              );
            }
            throw batchErr;
          }
        }
      } else {
        const uploadIds: string[] = [];
        if (effectiveMediaMode === 'VOICE' || effectiveMediaMode === 'VIDEO') {
          const blob = recordedBlob?.blob ?? files[0];
          const pickedName = recordedBlob ? undefined : files[0]?.name;
          if (!blob) {
            throw new Error(
              `Record or choose a ${effectiveMediaMode === 'VOICE' ? 'voice' : 'video'} file`,
            );
          }
          const mimeType = resolveAndValidateMediaMime(
            effectiveMediaMode,
            recordedBlob?.mimeType || files[0]?.type,
            pickedName,
          );
          const uploaded = await uploadMediaFile(
            capsuleId,
            {
              kind,
              mediaCategory: effectiveMediaMode,
              file: blob,
              mimeType,
              filenameHint: pickedName,
            },
            { signal: ac.signal, onProgress: setProgress },
          );
          uploadIds.push(uploaded.uploadId);
        }

        try {
          if (activeTab === 'PRIVATE_NOTE') {
            await api.createPrivateNote(
              capsuleId,
              {
                recipientMemberIds: recipientIds,
                keepVisibleToSender,
                attachmentType: noteType,
                ...(text.trim() ? { text: text.trim() } : {}),
                ...(uploadIds.length > 0 ? { uploadIds } : {}),
              },
              ac.signal,
            );
          } else {
            await api.createItem(
              capsuleId,
              {
                type: activeTab,
                ...(text.trim() ? { text: text.trim() } : {}),
                ...(targetName.trim() ? { targetName: targetName.trim() } : {}),
                ...(creditedName.trim()
                  ? { creditedName: creditedName.trim() }
                  : {}),
                ...(uploadIds.length > 0 ? { uploadIds } : {}),
              },
              ac.signal,
            );
          }
        } catch (commitErr) {
          await abortBatch(uploadIds);
          throw commitErr;
        }
      }

      resetForm();
      triggerConfettiBurst();
      await onSubmitted();
    } catch (err) {
      if ((err as { name?: string }).name !== 'AbortError') {
        setError((err as Error).message);
      }
    } finally {
      setIsSubmitting(false);
      abortRef.current = null;
    }
  };

  return (
    <div className="paper-card relative overflow-hidden rounded-3xl p-5 pt-7 sm:p-6 sm:pt-8">
      <div className="ticking-bar" aria-hidden="true" />
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#c42336]">
            Wrap &amp; Seal
          </span>
          <h2 className="bodoni text-2xl font-bold text-[#154e34]">
            Drop a Keepsake
          </h2>
        </div>
        <span className="marker text-2xl text-[#154e34]">
          Sealed till reveal!
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((tab) => {
          const active = activeTab === tab;
          const label =
            tab === 'VOICE'
              ? 'Voice Note'
              : tab === 'VIDEO'
                ? 'Video Wish'
                : tab === 'PHOTO_SET'
                  ? 'Photo Drop'
                  : tab === 'PREDICTION'
                    ? 'Prediction'
                    : 'Private Note';
          return (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setActiveTab(tab);
                setError(null);
                setFiles([]);
                setRecordedBlob(null);
              }}
              className={`min-h-[44px] rounded-full px-4 text-xs font-bold uppercase tracking-wider transition ${
                active
                  ? 'bg-[#154e34] text-white shadow-sm'
                  : 'border border-[#221d1a]/15 bg-[#f7f4ed] text-[#221d1a] hover:bg-[#dce8f0]'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
        {activeTab === 'PRIVATE_NOTE' && (
          <div className="space-y-3 rounded-2xl border border-[#8bc3db]/55 bg-[#edf5f8] p-4">
            <div className="flex items-center gap-2 text-xs font-bold text-[#511a39]">
              <Lock className="h-4 w-4 text-[#c42336]" />
              Sealed only for selected recipients (even the Host cannot peek)
            </div>
            <div className="flex flex-wrap gap-2">
              {members
                .filter((m) => m.memberId !== callerMemberId)
                .map((m) => {
                  const selected = recipientIds.includes(m.memberId);
                  return (
                    <button
                      key={m.memberId}
                      type="button"
                      onClick={() => toggleRecipient(m.memberId)}
                      className={`min-h-[44px] rounded-full px-4 text-xs font-bold transition ${
                        selected
                          ? 'bg-[#c42336] text-white shadow-sm'
                          : 'border border-[#221d1a]/15 bg-white text-[#221d1a] hover:bg-[#dce8f0]/50'
                      }`}
                    >
                      {resolveDisplayName(m.memberId)}
                    </button>
                  );
                })}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(['TEXT', 'VOICE', 'VIDEO', 'PHOTO_SET'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setNoteType(t);
                    setFiles([]);
                    setRecordedBlob(null);
                  }}
                  className={`min-h-[44px] rounded-xl px-3.5 text-xs font-bold ${
                    noteType === t
                      ? 'bg-[#154e34] text-white'
                      : 'border border-[#221d1a]/15 bg-white text-[#221d1a]'
                  }`}
                >
                  {t === 'PHOTO_SET' ? 'Photos' : t}
                </button>
              ))}
            </div>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-xs font-medium text-[#221d1a]">
              <input
                type="checkbox"
                checked={keepVisibleToSender}
                onChange={(e) => setKeepVisibleToSender(e.target.checked)}
                className="h-4 w-4 accent-[#154e34]"
              />
              Also visible to me on Reveal Day
            </label>
          </div>
        )}

        {(effectiveMediaMode === 'VOICE' || effectiveMediaMode === 'VIDEO') && (
          <div className="space-y-2">
            <MediaRecorderPanel
              key={`${effectiveMediaMode}-${recorderResetKey}`}
              kind={effectiveMediaMode === 'VOICE' ? 'audio' : 'video'}
              onCaptured={(blob, mimeType) => {
                setRecordedBlob({ blob, mimeType });
                setFiles([]);
              }}
              onClear={() => setRecordedBlob(null)}
            />
            <label className="flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-[#154e34]/35 bg-[#f7f4ed] px-4 text-xs font-semibold text-[#154e34] hover:bg-[#dce8f0]/60">
              {effectiveMediaMode === 'VOICE' ? (
                <Mic className="h-4 w-4 text-[#c42336]" />
              ) : (
                <Video className="h-4 w-4 text-[#c42336]" />
              )}
              <span>
                {files[0]
                  ? `Selected: ${files[0].name}`
                  : `Or choose a ${effectiveMediaMode === 'VOICE' ? 'audio' : 'video'} file`}
              </span>
              <input
                type="file"
                accept={
                  effectiveMediaMode === 'VOICE' ? 'audio/*' : 'video/*'
                }
                className="hidden"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  e.target.value = '';
                  if (chosen) {
                    setFiles([chosen]);
                    setRecordedBlob(null);
                  }
                }}
              />
            </label>
          </div>
        )}

        {effectiveMediaMode === 'PHOTO_SET' && (
          <label className="flex min-h-[60px] cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-[#154e34]/35 bg-[#edf5f8]/70 px-4 py-3 text-sm font-semibold text-[#154e34] hover:bg-[#dce8f0]">
            <Camera className="h-5 w-5 text-[#c42336]" />
            <span>
              {files.length > 0
                ? `${files.length} photo(s) ready`
                : `Pick 1–${MAX_PHOTOS_PER_DROP} photos (supports iPhone HEIC)`}
            </span>
            <input
              type="file"
              multiple
              accept="image/*,.heic,.heif"
              className="hidden"
              onChange={(e) => {
                const rawPicked = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (rawPicked.length > MAX_PHOTOS_PER_DROP) {
                  setError(`Selected ${rawPicked.length} photos; keeping the first ${MAX_PHOTOS_PER_DROP} per drop.`);
                } else {
                  setError(null);
                }
                setFiles(rawPicked.slice(0, MAX_PHOTOS_PER_DROP));
              }}
            />
          </label>
        )}

        <textarea
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          required={
            effectiveMediaMode === 'PREDICTION' || effectiveMediaMode === 'TEXT'
          }
          placeholder={
            effectiveMediaMode === 'PREDICTION'
              ? 'Write a bold prediction for next year...'
              : activeTab === 'PRIVATE_NOTE'
                ? 'Write a heartfelt note...'
                : 'Optional caption or note...'
          }
          className="w-full rounded-2xl border border-[#221d1a]/20 bg-white p-3.5 text-sm text-[#221d1a] placeholder:text-[#594f47]/65 focus:border-[#154e34] focus:outline-none focus:ring-2 focus:ring-[#8bc3db]/50"
        />

        {activeTab === 'PREDICTION' && (
          <input
            value={targetName}
            onChange={(e) => setTargetName(e.target.value)}
            placeholder="Optional: Who is this prediction about?"
            className="min-h-[44px] w-full rounded-xl border border-[#221d1a]/20 bg-white px-3.5 text-sm text-[#221d1a] placeholder:text-[#594f47]/65"
          />
        )}

        {activeTab !== 'PRIVATE_NOTE' && (
          <input
            value={creditedName}
            onChange={(e) => setCreditedName(e.target.value)}
            placeholder="Shared device? Recorded with / for: [Name]"
            className="min-h-[44px] w-full rounded-xl border border-[#221d1a]/20 bg-white px-3.5 text-sm text-[#221d1a] placeholder:text-[#594f47]/65"
          />
        )}

        {progress && (
          <div
            aria-live="polite"
            className="rounded-2xl border border-[#8bc3db]/60 bg-[#edf5f8] p-3 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-[#154e34]">{progress.label}</span>
              <button
                type="button"
                onClick={cancelUpload}
                className="inline-flex min-h-[44px] items-center gap-1 px-2 font-semibold text-[#c42336] underline"
              >
                <X className="h-3.5 w-3.5" />
                Cancel
              </button>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#221d1a]/10">
              <div
                className="h-full bg-[#c42336] transition-all"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <p className="text-xs font-semibold text-[#c42336]">{error}</p>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="btn-mash btn-cran w-full"
        >
          {isSubmitting ? (
            <Upload className="h-4 w-4 animate-bounce" />
          ) : (
            <Sparkles className="h-4 w-4" />
          )}
          {isSubmitting
            ? 'Wrapping Keepsake...'
            : activeTab === 'PRIVATE_NOTE'
              ? 'Seal Private Note'
              : 'Wrap & Drop Keepsake'}
        </button>
      </form>
    </div>
  );
}
