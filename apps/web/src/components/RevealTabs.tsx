import type { RevealResponse, VoteVerdict } from '@festive/shared';
import {
  ChevronLeft,
  ChevronRight,
  Lock,
  Monitor,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import heroDioramaImg from '../assets/hero-liberty-papercraft.jpg';
import robinSpotImg from '../assets/robin-spot.jpg';
import type { FestiveThemeConfig } from '../state/themes.js';
import { triggerConfettiBurst } from './FestiveAtmosphere.js';
import { MediaPlayerWithFallback } from './MediaPlayerWithFallback.js';
import { ModalDialog } from './ModalDialog.js';

type RevealTab = 'STORY' | 'BOARD' | 'ARENA' | 'NOTES';

export function RevealTabs({
  reveal,
  theme,
  isAuthenticated,
  isHost = false,
  resolveDisplayName,
  onVote,
  onDeleteItem,
  onReclaimClick,
  sampleUnlockAction,
}: {
  reveal: RevealResponse;
  theme: FestiveThemeConfig;
  isAuthenticated: boolean;
  isHost?: boolean;
  resolveDisplayName: (memberId: string) => string;
  onVote: (itemId: string, verdict: VoteVerdict) => Promise<void>;
  onDeleteItem?: (itemId: string) => Promise<void>;
  onReclaimClick?: () => void;
  sampleUnlockAction?: () => void;
}) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<RevealTab>('STORY');
  const [storyIdx, setStoryIdx] = useState(0);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [mediaPlaying, setMediaPlaying] = useState(false);
  const [projectorMode, setProjectorMode] = useState(false);
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [lightboxUrls, setLightboxUrls] = useState<string[] | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!lightboxUrls) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxUrls(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxUrls]);

  const items = reveal.items;
  const safeStoryIdx = items.length > 0 && storyIdx < items.length ? storyIdx : 0;
  const currentStoryItem = items[safeStoryIdx];

  useEffect(() => {
    if (items.length > 0 && storyIdx >= items.length) {
      setStoryIdx(0);
    } else if (items.length === 0 && storyIdx !== 0) {
      setStoryIdx(0);
    }
  }, [items.length, storyIdx]);

  useEffect(() => {
    if (!projectorMode) return;
    if (tab === 'NOTES') {
      setTab('STORY');
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setProjectorMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [projectorMode, tab]);

  useEffect(() => {
    if (
      tab !== 'STORY' ||
      !autoAdvance ||
      mediaPlaying ||
      items.length <= 1
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setStoryIdx((idx) => (idx + 1) % items.length);
    }, 6500);
    return () => clearInterval(timer);
  }, [tab, autoAdvance, mediaPlaying, items.length]);

  const filteredItems =
    typeFilter === 'ALL' ? items : items.filter((i) => i.type === typeFilter);
  const predictions = items.filter((i) => i.type === 'PREDICTION');

  const containerCls = projectorMode
    ? 'fixed inset-0 z-50 overflow-y-auto bg-[#0f2f20] p-4 text-[#f7f4ed] sm:p-8'
    : 'space-y-6';

  return (
    <div className={containerCls}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className={`grid w-full grid-cols-2 gap-1.5 rounded-2xl p-1.5 shadow-sm sm:inline-flex sm:w-auto sm:flex-wrap sm:rounded-full ${
            projectorMode ? 'bg-white/10' : 'bg-[#154e34]'
          }`}
        >
          {(
            [
              ['STORY', 'Story Mode'],
              ['BOARD', 'Memory Board'],
              ['ARENA', 'Prediction Arena'],
              ...(projectorMode ? [] : ([['NOTES', 'Private Notes']] as const)),
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setMediaPlaying(false);
                setTab(id);
              }}
              className={`min-h-[44px] rounded-xl px-3 text-xs font-bold uppercase tracking-wider transition sm:rounded-full sm:px-4 ${
                tab === id
                  ? 'bg-[#fffdf8] text-[#154e34] shadow'
                  : 'text-[#f7f4ed] hover:bg-white/10'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setProjectorMode((p) => !p)}
            className="btn-mash btn-ice px-4 text-xs"
          >
            <Monitor className="h-4 w-4" />
            {projectorMode ? 'Exit TV Mode' : 'TV / Projector'}
          </button>
          <button
            type="button"
            onClick={() =>
              navigate('/create', {
                state: {
                  prefillTitle: `${reveal.capsule.title} (Next Year)`,
                  prefillTheme: reveal.capsule.theme,
                  ...(reveal.capsule.customThemeLabel
                    ? { prefillCustomThemeLabel: reveal.capsule.customThemeLabel }
                    : {}),
                },
              })
            }
            className="btn-mash btn-cran px-4 text-xs"
          >
            <Sparkles className="h-4 w-4" />
            Seal Next Year&apos;s Capsule
          </button>
        </div>
      </div>

      {tab === 'STORY' && (
        <div
          className={
            projectorMode
              ? 'mx-auto mt-6 max-w-5xl rounded-3xl border border-white/15 bg-black/25 p-6 sm:p-10'
              : 'paper-card rounded-3xl p-5 sm:p-8'
          }
        >
          {currentStoryItem ? (
            <div className="grid items-center gap-7 md:grid-cols-2">
              {/* Left: Taped Polaroid Frame */}
              <div className="relative mx-auto w-full max-w-md -rotate-1 bg-[#fffdf8] p-4 pb-6 text-[#221d1a] shadow-[0_22px_44px_rgba(34,29,26,0.14)]">
                <div
                  className="ticking-bar"
                  style={{
                    top: '-9px',
                    left: '50%',
                    right: 'auto',
                    width: '110px',
                    transform: 'translateX(-50%) rotate(-2deg)',
                  }}
                  aria-hidden="true"
                />
                {currentStoryItem.mediaItems.length > 0 ? (
                  <div className="space-y-2.5">
                    {currentStoryItem.mediaItems.map((m) => (
                      <MediaPlayerWithFallback
                        key={m.key}
                        url={m.url}
                        mimeType={m.mimeType}
                        projectorMode={projectorMode}
                        onPlayStateChange={setMediaPlaying}
                      />
                    ))}
                  </div>
                ) : (
                  <img
                    src={heroDioramaImg}
                    alt="Festive keepsake backdrop"
                    className="h-56 w-full object-cover object-right"
                  />
                )}
                <div className="marker mt-3 text-center text-3xl leading-tight text-[#154e34]">
                  {resolveDisplayName(currentStoryItem.authorMemberId)}
                  {currentStoryItem.creditedName
                    ? ` (With/For ${currentStoryItem.creditedName})`
                    : ''}
                </div>
              </div>

              {/* Right: Editorial Quote & Controls */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-block rounded-full bg-[#c42336] px-3.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.16em] text-white">
                    {safeStoryIdx + 1} / {items.length} ·{' '}
                    {currentStoryItem.type.replace('_', ' ')}
                  </span>

                  <label
                    className={`flex min-h-[44px] cursor-pointer items-center gap-2 text-xs font-medium ${
                      projectorMode ? 'text-[#f7f4ed]/90' : 'text-[#594f47]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={autoAdvance}
                      onChange={(e) => setAutoAdvance(e.target.checked)}
                      className="h-4 w-4 accent-[#154e34]"
                    />
                    Auto-advance {mediaPlaying ? '(paused for media)' : ''}
                  </label>
                </div>

                {currentStoryItem.targetName && (
                  <div
                    className={`text-xs font-bold uppercase tracking-[0.14em] ${
                      projectorMode ? 'text-[#f5d57d]' : 'text-[#c42336]'
                    }`}
                  >
                    Prediction for {currentStoryItem.targetName}
                  </div>
                )}

                {currentStoryItem.text ? (
                  <blockquote
                    className={`bodoni text-2xl leading-[1.15] sm:text-4xl ${
                      projectorMode ? 'text-[#f7f4ed]' : 'text-[#154e34]'
                    }`}
                  >
                    &ldquo;{currentStoryItem.text}&rdquo;
                  </blockquote>
                ) : (
                  <p
                    className={`bodoni text-2xl italic ${
                      projectorMode ? 'text-[#f7f4ed]/85' : 'text-[#594f47]'
                    }`}
                  >
                    A keepsake unwrapped from the vault.
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setMediaPlaying(false);
                      setStoryIdx((i) => (i - 1 + items.length) % items.length);
                    }}
                    className="btn-mash btn-paper px-5 text-xs"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Previous
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMediaPlaying(false);
                      setStoryIdx((i) => (i + 1) % items.length);
                    }}
                    className="btn-mash btn-spruce px-5 text-xs"
                  >
                    Next
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-center text-sm text-[#594f47]">
              No public items in this capsule.
            </p>
          )}
        </div>
      )}

      {tab === 'BOARD' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {['ALL', 'PHOTO_SET', 'VOICE', 'VIDEO', 'PREDICTION'].map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setTypeFilter(f)}
                className={`min-h-[44px] rounded-full px-4 text-xs font-bold uppercase tracking-wider transition ${
                  typeFilter === f
                    ? 'bg-[#c42336] text-white shadow'
                    : 'border border-[#221d1a]/15 bg-[#fffdf8] text-[#221d1a] hover:bg-[#dce8f0]'
                }`}
              >
                {f === 'ALL' ? 'All Memories' : f.replace('_', ' ')}
              </button>
            ))}
          </div>

          {actionError && (
            <p role="alert" className="text-xs font-semibold text-[#c42336]">
              {actionError}
            </p>
          )}

          <div className="grid gap-5 md:grid-cols-2">
            {filteredItems.map((item) => (
              <div
                key={item.itemId}
                className={`relative space-y-3 overflow-hidden rounded-3xl border p-5 pt-7 ${theme.cardSurface}`}
              >
                <div className="ticking-bar" aria-hidden="true" />
                <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#594f47]">
                  <span className="text-[#154e34]">
                    {resolveDisplayName(item.authorMemberId)}
                    {item.creditedName ? ` · With/For ${item.creditedName}` : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-[#dce8f0] px-2.5 py-0.5 text-[10px] uppercase tracking-wider text-[#154e34]">
                      {item.type}
                    </span>
                    {isHost && onDeleteItem && (
                      <button
                        type="button"
                        aria-label={`Remove item by ${resolveDisplayName(item.authorMemberId)}`}
                        onClick={async () => {
                          setActionError(null);
                          try {
                            await onDeleteItem(item.itemId);
                          } catch (err) {
                            setActionError(
                              (err as Error).message || 'Could not remove item.',
                            );
                          }
                        }}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[#c42336]/10 text-[#c42336] hover:bg-[#c42336]/20"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
                {item.text && (
                  <p className="bodoni text-xl leading-snug text-[#221d1a]">
                    {item.text}
                  </p>
                )}
                {item.mediaItems.map((m) => (
                  <MediaPlayerWithFallback
                    key={m.key}
                    url={m.url}
                    mimeType={m.mimeType}
                  />
                ))}
                {item.mediaItems.some((m) => m.mimeType.startsWith('image/')) && (
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxUrls(
                        item.mediaItems
                          .filter((m) => m.mimeType.startsWith('image/'))
                          .map((m) => m.url),
                      )
                    }
                    className="inline-flex min-h-[44px] items-center text-xs font-bold text-[#c42336] underline"
                  >
                    Open full-size gallery
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'ARENA' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            {actionError && (
              <p
                role="alert"
                className="rounded-2xl border border-[#c42336]/30 bg-[#fff5f5] px-4 py-3 text-xs font-semibold text-[#c42336]"
              >
                {actionError}
              </p>
            )}
            {predictions.length === 0 ? (
              <p className="paper-card rounded-3xl p-6 text-center text-sm text-[#594f47]">
                No predictions were sealed in this capsule.
              </p>
            ) : (
              predictions.map((p) => (
                <div
                  key={p.itemId}
                  className="paper-card relative space-y-3 overflow-hidden rounded-3xl p-6 pt-7"
                >
                  <div className="ticking-bar" aria-hidden="true" />
                  <div className="text-xs font-bold uppercase tracking-wider text-[#c42336]">
                    {resolveDisplayName(p.authorMemberId)}
                    {p.targetName ? ` · About ${p.targetName}` : ''}
                  </div>
                  <p className="bodoni text-2xl leading-tight text-[#154e34]">
                    &ldquo;{p.text}&rdquo;
                  </p>
                  <div className="flex flex-wrap gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={!isAuthenticated && !sampleUnlockAction}
                      onClick={async (e) => {
                        setActionError(null);
                        try {
                          await onVote(p.itemId, 'SPOT_ON');
                          triggerConfettiBurst(e);
                        } catch (err) {
                          setActionError(
                            (err as Error).message || 'Could not record vote.',
                          );
                        }
                      }}
                      className={`btn-mash px-4 text-xs ${
                        p.myVote === 'SPOT_ON'
                          ? 'bg-[#c42336] text-white ring-2 ring-[#d4a038]'
                          : 'bg-[#f7f4ed] text-[#154e34] border border-[#154e34]/25'
                      }`}
                    >
                      <ThumbsUp className="h-4 w-4" />
                      Spot On! ({p.spotOnCount})
                    </button>
                    <button
                      type="button"
                      disabled={!isAuthenticated && !sampleUnlockAction}
                      onClick={async (e) => {
                        setActionError(null);
                        try {
                          await onVote(p.itemId, 'NOT_EVEN_CLOSE');
                          triggerConfettiBurst(e);
                        } catch (err) {
                          setActionError(
                            (err as Error).message || 'Could not record vote.',
                          );
                        }
                      }}
                      className={`btn-mash px-4 text-xs ${
                        p.myVote === 'NOT_EVEN_CLOSE'
                          ? 'bg-[#8bc3db] text-[#221d1a] ring-2 ring-[#154e34]'
                          : 'bg-[#f7f4ed] text-[#594f47] border border-[#221d1a]/20'
                      }`}
                    >
                      <ThumbsDown className="h-4 w-4" />
                      Not Even Close! ({p.notEvenCloseCount})
                    </button>
                    {!isAuthenticated && !sampleUnlockAction && onReclaimClick && (
                      <button
                        type="button"
                        onClick={onReclaimClick}
                        className="btn-mash btn-spruce px-4 text-xs"
                      >
                        Reclaim Spot to Vote
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="paper-card h-fit rounded-3xl p-5">
            <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-[#154e34]">
              <Trophy className="h-4 w-4 text-[#d4a038]" />
              Group Oracle Leaderboard
            </h3>
            <div className="mt-3 space-y-2">
              {reveal.oracleLeaderboard.length === 0 ? (
                <p className="text-xs text-[#594f47]">
                  Vote on predictions to crown the Group Oracle!
                </p>
              ) : (
                reveal.oracleLeaderboard.map((entry, idx) => (
                  <div
                    key={entry.memberId}
                    className="flex items-center justify-between rounded-2xl border border-[#221d1a]/10 bg-[#f7f4ed] px-3.5 py-2.5 text-sm"
                  >
                    <span className="font-semibold text-[#221d1a]">
                      #{idx + 1} {resolveDisplayName(entry.memberId)}
                    </span>
                    <span className="font-mono font-bold text-[#c42336]">
                      {entry.spotOnVotes}/{entry.totalVotes}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'NOTES' && (
        <div className="paper-card rounded-3xl p-6">
          {!isAuthenticated ? (
            <div className="space-y-3 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#edf5f8] text-[#154e34]">
                <Lock className="h-7 w-7 text-[#c42336]" />
              </div>
              <p className="text-sm text-[#594f47]">
                Reclaim your spot to check if any Private Notes were sealed for
                you.
              </p>
              {(onReclaimClick || sampleUnlockAction) && (
                <button
                  type="button"
                  onClick={sampleUnlockAction ?? onReclaimClick}
                  className="btn-mash btn-cran text-xs"
                >
                  {sampleUnlockAction
                    ? 'Unlock Sample Note (PIN: 1234)'
                    : 'Reclaim My Spot'}
                </button>
              )}
            </div>
          ) : reveal.privateNotes.length === 0 ? (
            <p className="text-center text-sm text-[#594f47]">
              No Private Notes were addressed to your spot in this capsule.
            </p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {reveal.privateNotes.map((note) => (
                <div
                  key={note.noteId}
                  className="relative space-y-2 rounded-2xl border border-[#8bc3db]/60 bg-[#edf5f8] p-5 shadow-md"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#511a39]">
                      From {resolveDisplayName(note.senderMemberId)} →{' '}
                      {note.recipientMemberIds
                        .map(resolveDisplayName)
                        .join(', ')}
                    </span>
                    <img
                      src={robinSpotImg}
                      alt=""
                      className="robin-img h-10 w-10"
                    />
                  </div>
                  {note.text && (
                    <p className="bodoni text-xl text-[#221d1a]">{note.text}</p>
                  )}
                  {note.mediaItems.map((m) => (
                    <MediaPlayerWithFallback
                      key={m.key}
                      url={m.url}
                      mimeType={m.mimeType}
                    />
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <ModalDialog
        open={Boolean(lightboxUrls)}
        onClose={() => setLightboxUrls(null)}
        ariaLabel="Expanded keepsake"
        backdropClassName="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-[#221d1a]/90 p-6"
        className="relative flex w-full max-w-5xl flex-col items-center justify-center gap-4 outline-none"
      >
        <button
          type="button"
          onClick={() => setLightboxUrls(null)}
          aria-label="Close lightbox"
          className="absolute right-0 top-0 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
        >
          <X className="h-6 w-6" />
        </button>
        <div className="flex max-h-[80vh] flex-wrap justify-center gap-4 overflow-y-auto pt-10">
          {(lightboxUrls ?? []).map((u) => (
            <img
              key={u}
              src={u}
              alt="Expanded keepsake"
              className="max-h-[75vh] rounded-2xl bg-[#fffdf8] p-2 object-contain shadow-2xl"
            />
          ))}
        </div>
      </ModalDialog>
    </div>
  );
}
