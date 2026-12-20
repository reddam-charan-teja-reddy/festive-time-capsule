import type {
  AuthorItemView,
  AuthorPrivateNoteView,
  WrappedItemStub,
} from '@festive/shared';
import { Lock, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import robinSpotImg from '../assets/robin-spot.jpg';
import type { FestiveThemeConfig } from '../state/themes.js';
import { formatInTimezone } from './CountdownTimer.js';
import { triggerConfettiBurst } from './FestiveAtmosphere.js';
import { MediaPlayerWithFallback } from './MediaPlayerWithFallback.js';

function describeWrappedStub(item: WrappedItemStub): string {
  switch (item.type) {
    case 'PHOTO_SET':
      return `${item.mediaCount} ${item.mediaCount === 1 ? 'photo' : 'photos'}`;
    case 'VOICE':
      return 'Voice wish';
    case 'VIDEO':
      return 'Video wish';
    case 'PREDICTION':
      return 'Sealed prediction';
  }
}

function getKeepsakeTag(item: WrappedItemStub): string {
  switch (item.type) {
    case 'PHOTO_SET':
      return 'Polaroid Bauble';
    case 'VOICE':
      return 'Voice Gift Box';
    case 'VIDEO':
      return 'Robin Reel';
    case 'PREDICTION':
      return 'Oracle Bet';
  }
}

export function WrappedKeepsakesFeed({
  items,
  unlockAt,
  theme,
  resolveDisplayName,
}: {
  items: WrappedItemStub[];
  unlockAt: number;
  theme: FestiveThemeConfig;
  resolveDisplayName: (memberId: string) => string;
}) {
  const [jigglingId, setJigglingId] = useState<string | null>(null);
  const [activeTooltipId, setActiveTooltipId] = useState<string | null>(null);
  const jiggleTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (jiggleTimerRef.current !== undefined) clearTimeout(jiggleTimerRef.current);
    };
  }, []);

  if (items.length === 0) {
    return (
      <div className="paper-card rounded-3xl border-dashed p-8 text-center text-[#594f47]">
        <div className="text-3xl">{theme.wrapIcon}</div>
        <p className="bodoni mt-2 text-lg font-medium text-[#154e34]">
          No keepsakes wrapped yet — be the first to seal a memory!
        </p>
      </div>
    );
  }

  return (
    <div className="garland-stage">
      <svg
        className="branch-curve"
        preserveAspectRatio="none"
        viewBox="0 0 1200 110"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M-20 20 Q 300 72 600 24 T 1220 30"
          stroke="#154e34"
          strokeWidth="7"
          strokeLinecap="round"
        />
        <path
          d="M-20 20 Q 300 72 600 24 T 1220 30"
          stroke="#d4a038"
          strokeWidth="2"
          strokeDasharray="6 14"
        />
      </svg>

      <div className="staggered-gifts">
        {items.map((item, idx) => {
          const authorName = resolveDisplayName(item.authorMemberId);
          const isJiggling = jigglingId === item.itemId;
          const showTip = activeTooltipId === item.itemId;
          const shapeIdx = idx % 4;
          const staggerClass = `stagger-d${shapeIdx}`;
          const stubText = describeWrappedStub(item);

          const onCardTap = (e: React.MouseEvent<HTMLButtonElement>) => {
            triggerConfettiBurst(e);
            setJigglingId(item.itemId);
            setActiveTooltipId(item.itemId);
            if (jiggleTimerRef.current !== undefined) clearTimeout(jiggleTimerRef.current);
            jiggleTimerRef.current = window.setTimeout(() => setJigglingId(null), 450);
          };

          if (shapeIdx === 0) {
            return (
              <div
                key={item.itemId}
                className={`flex flex-col items-center ${staggerClass}`}
              >
                <button
                  type="button"
                  onClick={onCardTap}
                  className={`bauble-cranberry ${isJiggling ? 'animate-jiggle' : ''}`}
                >
                  <span
                    aria-hidden="true"
                    className="absolute -top-[11px] h-[13px] w-[30px] rounded-t bg-[#d4a038]"
                  />
                  <span className="text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#f5d57d]">
                    {getKeepsakeTag(item)}
                  </span>
                  <span className="marker my-1 text-3xl leading-none text-white">
                    {authorName}
                  </span>
                  <span className="text-xs text-white/95">
                    {stubText}
                    {item.creditedName
                      ? ` · With / For: ${item.creditedName}`
                      : ''}
                  </span>
                  <Lock className="mt-1.5 h-3.5 w-3.5 opacity-80" />
                </button>
                {showTip && (
                  <div className="mt-2 rounded-xl border border-[#221d1a]/10 bg-[#fffdf8] px-3 py-1.5 text-center text-xs font-medium text-[#221d1a] shadow">
                    Wrapped by {authorName} · Unwraps {formatInTimezone(unlockAt)}
                  </div>
                )}
              </div>
            );
          }

          if (shapeIdx === 1) {
            return (
              <div
                key={item.itemId}
                className={`flex w-full flex-col items-center ${staggerClass}`}
              >
                <button
                  type="button"
                  onClick={onCardTap}
                  className={`tick-parcel ${isJiggling ? 'animate-jiggle' : ''}`}
                >
                  <span className="ticking-bar" aria-hidden="true" />
                  <span className="mt-1 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#c42336]">
                      {getKeepsakeTag(item)}
                    </span>
                    <Lock className="h-3.5 w-3.5 text-[#594f47]" />
                  </span>
                  <span className="marker my-1 block text-3xl leading-none text-[#154e34]">
                    {authorName}
                  </span>
                  <span className="block text-xs text-[#594f47]">
                    {stubText}
                    {item.creditedName
                      ? ` · With / For: ${item.creditedName}`
                      : ''}
                  </span>
                  {showTip && (
                    <span className="mt-2.5 block rounded-lg bg-[#dce8f0]/65 px-2.5 py-1.5 text-xs font-medium text-[#221d1a]">
                      Wrapped by {authorName} · Unwraps{' '}
                      {formatInTimezone(unlockAt)}
                    </span>
                  )}
                </button>
              </div>
            );
          }

          if (shapeIdx === 2) {
            return (
              <div
                key={item.itemId}
                className={`flex w-full flex-col items-center ${staggerClass}`}
              >
                <button
                  type="button"
                  onClick={onCardTap}
                  className={`robin-letter ${isJiggling ? 'animate-jiggle' : ''}`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#511a39]">
                      {getKeepsakeTag(item)}
                    </span>
                    <img
                      src={robinSpotImg}
                      alt=""
                      className="robin-img h-10 w-10"
                    />
                  </span>
                  <span className="marker my-0.5 block text-3xl leading-none text-[#c42336]">
                    {authorName}
                  </span>
                  <span className="block text-xs text-[#594f47]">
                    {stubText}
                    {item.creditedName
                      ? ` · With / For: ${item.creditedName}`
                      : ''}
                  </span>
                  {showTip && (
                    <span className="mt-2.5 block rounded-lg bg-white/85 px-2.5 py-1.5 text-xs font-medium text-[#221d1a]">
                      Wrapped by {authorName} · Unwraps{' '}
                      {formatInTimezone(unlockAt)}
                    </span>
                  )}
                </button>
              </div>
            );
          }

          return (
            <div
              key={item.itemId}
              className={`flex w-full flex-col items-center ${staggerClass}`}
            >
              <button
                type="button"
                onClick={onCardTap}
                className={`spruce-bell ${isJiggling ? 'animate-jiggle' : ''}`}
              >
                <div className="text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#f5d57d]">
                  {getKeepsakeTag(item)}
                </div>
                <div className="marker my-1 text-3xl leading-none text-white">
                  {authorName}
                </div>
                <div className="text-xs text-white/90">
                  {stubText}
                  {item.creditedName
                    ? ` · With / For: ${item.creditedName}`
                    : ''}
                </div>
                <Lock className="mx-auto mt-1.5 h-3.5 w-3.5 opacity-80" />
              </button>
              {showTip && (
                <div className="mt-2 rounded-xl border border-[#221d1a]/10 bg-[#fffdf8] px-3 py-1.5 text-center text-xs font-medium text-[#221d1a] shadow">
                  Wrapped by {authorName} · Unwraps {formatInTimezone(unlockAt)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function MyDropsPanel({
  capsuleId,
  ownItems,
  ownPrivateNotes,
  isOpen,
  resolveDisplayName,
  onMutated,
}: {
  capsuleId: string;
  ownItems: AuthorItemView[];
  ownPrivateNotes: AuthorPrivateNoteView[];
  isOpen: boolean;
  resolveDisplayName: (memberId: string) => string;
  onMutated: () => Promise<void>;
}) {
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  if (!isOpen || (ownItems.length === 0 && ownPrivateNotes.length === 0)) {
    return null;
  }

  const saveEdit = async (itemId: string) => {
    setBusyId(itemId);
    setActionError(null);
    try {
      await api.patchItem(capsuleId, itemId, { text: editText });
      setEditingItemId(null);
      await onMutated();
    } catch (err) {
      setActionError((err as Error).message || 'Could not update item.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    setBusyId(itemId);
    setActionError(null);
    try {
      await api.deleteItem(capsuleId, itemId);
      await onMutated();
    } catch (err) {
      setActionError((err as Error).message || 'Could not delete item.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    setBusyId(noteId);
    setActionError(null);
    try {
      await api.deletePrivateNote(capsuleId, noteId);
      await onMutated();
    } catch (err) {
      setActionError((err as Error).message || 'Could not delete private note.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="paper-card space-y-3 rounded-3xl p-5">
      <h3 className="text-xs font-bold uppercase tracking-[0.16em] text-[#154e34]">
        My Drops (Editable While Open)
      </h3>
      {actionError && (
        <p role="alert" className="text-xs font-semibold text-[#c42336]">
          {actionError}
        </p>
      )}

      {ownItems.map((item) => (
        <div
          key={item.itemId}
          className="space-y-2 rounded-2xl border border-[#221d1a]/10 bg-[#f7f4ed] p-3.5"
        >
          <div className="flex items-center justify-between gap-2 text-xs text-[#594f47]">
            <span className="font-bold text-[#c42336]">
              {item.type}
              {item.creditedName ? ` · With/For ${item.creditedName}` : ''}
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setEditingItemId(item.itemId);
                  setEditText(item.text ?? '');
                }}
                aria-label="Edit item"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-white hover:bg-[#dce8f0]"
              >
                <Pencil className="h-4 w-4 text-[#154e34]" />
              </button>
              <button
                type="button"
                disabled={busyId === item.itemId}
                onClick={() => void handleDeleteItem(item.itemId)}
                aria-label="Delete item"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[#c42336]/10 text-[#c42336] hover:bg-[#c42336]/20 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>

          {editingItemId === item.itemId ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                className="min-h-[44px] flex-1 rounded-xl border border-[#221d1a]/20 bg-white px-3 text-sm text-[#221d1a]"
              />
              <button
                type="button"
                disabled={busyId === item.itemId}
                onClick={() => void saveEdit(item.itemId)}
                className="btn-mash btn-spruce min-h-[44px] px-4 text-xs"
              >
                Save
              </button>
            </div>
          ) : (
            item.text && <p className="text-sm text-[#221d1a]">{item.text}</p>
          )}

          {item.mediaItems.map((m) =>
            m.previewUrl ? (
              <MediaPlayerWithFallback
                key={m.key}
                url={m.previewUrl}
                mimeType={m.mimeType}
              />
            ) : null,
          )}
        </div>
      ))}

      {ownPrivateNotes.map((note) => (
        <div
          key={note.noteId}
          className="space-y-2 rounded-2xl border border-[#8bc3db]/55 bg-[#edf5f8] p-3.5"
        >
          <div className="flex items-center justify-between text-xs font-bold text-[#511a39]">
            <span>
              Private Note →{' '}
              {note.recipientMemberIds.map(resolveDisplayName).join(', ')}
            </span>
            <button
              type="button"
              disabled={busyId === note.noteId}
              onClick={() => void handleDeleteNote(note.noteId)}
              aria-label="Delete private note"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[#c42336]/10 text-[#c42336] disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
          {note.text && <p className="text-sm text-[#221d1a]">{note.text}</p>}
          {note.mediaItems.map((m) =>
            m.previewUrl ? (
              <MediaPlayerWithFallback
                key={m.key}
                url={m.previewUrl}
                mimeType={m.mimeType}
              />
            ) : null,
          )}
        </div>
      ))}
    </div>
  );
}
