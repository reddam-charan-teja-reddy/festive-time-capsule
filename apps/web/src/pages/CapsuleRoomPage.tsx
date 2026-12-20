import {
  CAPSULE_HARD_MAX_BYTES,
  CAPSULE_SOFT_WARN_BYTES,
  type VoteVerdict,
} from '@festive/shared';
import {
  AlertTriangle,
  Calendar,
  Clock,
  Copy,
  KeyRound,
  Lock,
  LogOut,
  PlusCircle,
  QrCode,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Link,
  useLocation,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { api, ApiClientError } from '../api/client.js';
import {
  JoinCapsuleModal,
  PasscodeGate,
  ReclaimAndResetModal,
} from '../components/AuthModals.js';
import { CountdownTimer } from '../components/CountdownTimer.js';
import { triggerConfettiBurst } from '../components/FestiveAtmosphere.js';
import { FestiveShell } from '../components/FestiveShell.js';
import { KeepsakeComposer } from '../components/KeepsakeComposer.js';
import { ModalDialog } from '../components/ModalDialog.js';
import { QrCodeCard } from '../components/QrCodeCard.js';
import { RevealTabs } from '../components/RevealTabs.js';
import { RosterAndAliasesPanel } from '../components/RosterAndAliasesPanel.js';
import { SaveSpotModal } from '../components/SaveSpotModal.js';
import {
  MyDropsPanel,
  WrappedKeepsakesFeed,
} from '../components/WrappedKeepsakesFeed.js';
import { downloadCapsuleIcs } from '../media/ics.js';
import { CapsuleProvider, useCapsule } from '../state/CapsuleContext.js';
import { FESTIVE_THEMES } from '../state/themes.js';
import { saveRecentCapsule } from './HomePage.js';

interface RoomLocationState {
  hostSecretLink?: string;
  openShareKit?: boolean;
}

const inFlightKeyClaims = new Map<string, Promise<unknown>>();

function claimTokenOnce(key: string): Promise<unknown> {
  let pending = inFlightKeyClaims.get(key);
  if (!pending) {
    pending = api.claimToken(key).finally(() => {
      inFlightKeyClaims.delete(key);
    });
    inFlightKeyClaims.set(key, pending);
  }
  return pending;
}

function formatGigabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function CapsuleRoomContent({
  capsuleId,
  initialHostSecretLink,
  initialOpenShareKit,
  claimedSaveLink,
  keyClaimError,
}: {
  capsuleId: string;
  initialHostSecretLink: string | null;
  initialOpenShareKit: boolean;
  claimedSaveLink: string | null;
  keyClaimError: string | null;
}) {
  const {
    capsule,
    serverOffsetMs,
    members,
    aliases,
    me,
    items,
    revealData,
    sseStatus,
    passcodeRequired,
    loading,
    error,
    personalSaveLink,
    setPersonalSaveLink,
    refreshAll,
    refreshMe,
    refreshReveal,
    votePrediction,
    resolveDisplayName,
  } = useCapsule();

  const [joinOpen, setJoinOpen] = useState(false);
  const [reclaimOpen, setReclaimOpen] = useState(false);
  const [saveSpotOpen, setSaveSpotOpen] = useState(false);
  const [shareKitExpanded, setShareKitExpanded] = useState(initialOpenShareKit);
  const [hostSecretLink, setHostSecretLink] = useState<string | null>(
    initialHostSecretLink,
  );
  const [nudgeCopied, setNudgeCopied] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [graceModal, setGraceModal] = useState<{
    activeUploaders: string[];
  } | null>(null);
  const [sealingBusy, setSealingBusy] = useState(false);
  const composerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (claimedSaveLink && !personalSaveLink) {
      setPersonalSaveLink(claimedSaveLink);
    }
  }, [claimedSaveLink, personalSaveLink, setPersonalSaveLink]);

  useEffect(() => {
    if (capsule) {
      saveRecentCapsule({
        capsuleId: capsule.capsuleId,
        slug: capsule.slug,
        roomCode: capsule.roomCode,
        title: capsule.title,
        theme: capsule.theme,
      });
    }
  }, [capsule]);

  useEffect(() => {
    if (!graceModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGraceModal(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [graceModal]);

  if (loading && !capsule && !passcodeRequired) {
    return (
      <FestiveShell>
        <div className="mx-auto mt-16 max-w-md px-4 text-center">
          <div className="paper-card rounded-3xl px-6 py-5 text-sm font-medium text-[#154e34]">
            Opening capsule room...
          </div>
        </div>
      </FestiveShell>
    );
  }

  if (passcodeRequired && capsule === null) {
    return (
      <FestiveShell>
        <div className="mx-auto mt-10 px-4">
          <PasscodeGate
            capsuleId={capsuleId}
            title="Group Capsule Entry"
            onCleared={() => {
              void refreshAll();
            }}
          />
        </div>
      </FestiveShell>
    );
  }

  if (!capsule) {
    return (
      <FestiveShell>
        <div className="mx-auto mt-12 flex max-w-md flex-col items-center gap-4 px-4 text-center">
          <p className="text-base font-semibold text-[#c42336]">
            {error ?? 'Could not load this capsule room.'}
          </p>
          <Link to="/" className="btn-mash btn-spruce">
            Back to Home
          </Link>
        </div>
      </FestiveShell>
    );
  }

  if (passcodeRequired) {
    return (
      <FestiveShell bgClassName={FESTIVE_THEMES[capsule.theme].bgWash}>
        <div className="mx-auto mt-10 px-4">
          <PasscodeGate
            capsuleId={capsule.capsuleId}
            title={capsule.title}
            onCleared={() => {
              void refreshAll();
            }}
          />
        </div>
      </FestiveShell>
    );
  }

  const theme = FESTIVE_THEMES[capsule.theme];
  const inviteUrl = `${window.location.origin}/c/${capsule.slug}`;
  const isHost = me?.member.role === 'HOST';
  const totalBytes = capsule.totalBytes ?? 0;
  const isSoftWarn = totalBytes >= CAPSULE_SOFT_WARN_BYTES;
  const isHardFull = totalBytes >= CAPSULE_HARD_MAX_BYTES;
  const effectiveSaveLink = personalSaveLink ?? hostSecretLink;

  const handleExtendSeal = async (nextSealAt: number | null) => {
    setActionError(null);
    try {
      await api.extendSeal(capsule.capsuleId, nextSealAt);
      await refreshAll();
    } catch (err) {
      setActionError(
        err instanceof ApiClientError ? err.message : (err as Error).message,
      );
    }
  };

  const handleExtendBy = (deltaMs: number) => {
    const serverNow = Date.now() + serverOffsetMs;
    const base = capsule.sealAt ?? serverNow;
    const candidate = Math.min(base + deltaMs, capsule.unlockAt - 60_000);
    if (candidate <= serverNow) {
      setActionError('Seal cutoff must stay earlier than the unlock time.');
      return;
    }
    void handleExtendSeal(candidate);
  };

  const handleSealEarly = async (confirmGrace = false) => {
    setSealingBusy(true);
    setActionError(null);
    try {
      await api.sealCapsule(capsule.capsuleId, confirmGrace);
      setGraceModal(null);
      triggerConfettiBurst();
      await refreshAll();
    } catch (err) {
      if (
        err instanceof ApiClientError &&
        err.code === 'ACTIVE_UPLOADS_IN_PROGRESS'
      ) {
        setGraceModal({
          activeUploaders: err.details?.activeUploaders ?? [],
        });
      } else {
        setActionError(
          err instanceof ApiClientError ? err.message : (err as Error).message,
        );
      }
    } finally {
      setSealingBusy(false);
    }
  };

  const handleVote = async (itemId: string, verdict: VoteVerdict) => {
    setActionError(null);
    await votePrediction(itemId, verdict);
  };

  const handleHostDeleteRevealedItem = async (itemId: string) => {
    setActionError(null);
    await api.deleteItem(capsule.capsuleId, itemId);
    await Promise.all([refreshReveal(), refreshAll()]);
  };

  const handleRotateLink = async () => {
    if (
      effectiveSaveLink &&
      !window.confirm(
        'Generate a new Personal Save Link? Your previous saved link will immediately stop working.',
      )
    ) {
      return;
    }
    setActionError(null);
    try {
      const res = await api.rotateToken(capsule.capsuleId);
      setHostSecretLink(null);
      setPersonalSaveLink(res.personalSaveLink);
      setSaveSpotOpen(true);
    } catch (err) {
      setActionError(
        err instanceof ApiClientError ? err.message : (err as Error).message,
      );
    }
  };

  const handleLogout = async () => {
    setActionError(null);
    try {
      await api.logout(capsule.capsuleId);
      setPersonalSaveLink(null);
      setHostSecretLink(null);
      await refreshMe();
      await refreshAll();
    } catch (err) {
      setActionError(
        err instanceof ApiClientError ? err.message : (err as Error).message,
      );
    }
  };

  const copyWhatsappNudge = async () => {
    const msg = `We're wrapping memories in "${capsule.title}"! Drop yours before we seal the capsule: ${inviteUrl} (Room Code: ${capsule.roomCode})`;
    try {
      await navigator.clipboard.writeText(msg);
      setNudgeCopied(true);
      setTimeout(() => setNudgeCopied(false), 2000);
    } catch {
      setActionError(
        'Clipboard access blocked — copy the Room Code or invite link above.',
      );
    }
  };

  const scrollToComposer = () => {
    composerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <FestiveShell
      bgClassName={theme.bgWash}
      rightSlot={
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/" className="btn-mash btn-paper min-h-[44px] px-3.5 text-xs">
            ← All Rooms
          </Link>
          <span
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${
              sseStatus === 'LIVE'
                ? 'border-[#154e34]/25 bg-[#e6f3ec] text-[#154e34]'
                : 'border-[#d4a038]/40 bg-[#fdf6e4] text-[#7c5308]'
            }`}
          >
            {sseStatus === 'LIVE' ? (
              <Wifi className="h-3.5 w-3.5" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" />
            )}
            {sseStatus === 'LIVE' ? 'Live Sync' : sseStatus}
          </span>
        </div>
      }
    >
      <div className="mx-auto mt-3 max-w-[1260px] space-y-6 px-3.5 pb-24 sm:px-7 md:pb-8">
        {/* Session Controls Bar */}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {me ? (
            <>
              <span className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-[#154e34]/20 bg-[#fffdf8] px-3.5 text-xs font-bold text-[#154e34] shadow-sm">
                <ShieldCheck className="h-4 w-4 text-[#c42336]" />
                {me.member.displayName} ({me.member.role})
              </span>
              <button
                type="button"
                onClick={() => setSaveSpotOpen(true)}
                className="btn-mash btn-cran min-h-[44px] px-4 text-xs"
              >
                <Sparkles className="h-4 w-4" />
                Save My Spot
              </button>
              <button
                type="button"
                onClick={() => void handleRotateLink()}
                className="btn-mash btn-paper min-h-[44px] px-3.5 text-xs"
              >
                <KeyRound className="h-3.5 w-3.5 text-[#154e34]" />
                New Save Link
              </button>
              <button
                type="button"
                onClick={() => void handleLogout()}
                aria-label="Log out of this device"
                className="btn-mash btn-paper min-h-[44px] px-3.5 text-xs"
              >
                <LogOut className="h-3.5 w-3.5 text-[#594f47]" />
                Leave Device
              </button>
            </>
          ) : (
            <>
              {capsule.status === 'OPEN' && (
                <button
                  type="button"
                  onClick={() => setJoinOpen(true)}
                  className="btn-mash btn-cran min-h-[44px] px-5 text-xs"
                >
                  <UserPlus className="h-4 w-4" />
                  Join Capsule
                </button>
              )}
              <button
                type="button"
                onClick={() => setReclaimOpen(true)}
                className="btn-mash btn-spruce min-h-[44px] px-5 text-xs"
              >
                <KeyRound className="h-4 w-4" />
                Reclaim My Spot
              </button>
            </>
          )}
        </div>

        {keyClaimError && (
          <div
            role="alert"
            className="rounded-2xl border border-[#c42336]/35 bg-[#fdecee] px-4 py-3 text-sm font-medium text-[#c42336]"
          >
            Personal save link issue: {keyClaimError} — You can reclaim your
            spot with your PIN below.
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="rounded-2xl border border-[#c42336]/35 bg-[#fdecee] px-4 py-3 text-sm font-medium text-[#c42336]"
          >
            {actionError}
          </div>
        )}

        {/* Room Header */}
        <header className="paper-card relative overflow-hidden rounded-3xl p-5 pt-7 sm:p-7 sm:pt-8">
          <div className="ticking-bar" aria-hidden="true" />
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                <span
                  className={`rounded-full px-3 py-1 ${theme.pillBg} ${theme.pillText}`}
                >
                  {theme.badge} ·{' '}
                  {capsule.theme === 'CUSTOM' && capsule.customThemeLabel
                    ? capsule.customThemeLabel
                    : theme.name}
                </span>
                <span className="rounded-full border border-[#221d1a]/15 bg-[#f7f4ed] px-3 py-1 font-mono text-[#154e34]">
                  Code: {capsule.roomCode}
                </span>
                <span className="rounded-full bg-[#c42336] px-3 py-1 uppercase tracking-wider text-white">
                  {capsule.status}
                </span>
              </div>

              <h1 className="bodoni mt-3 text-3xl font-bold leading-[1.05] text-[#154e34] sm:text-5xl">
                {capsule.title}
              </h1>

              <p className="mt-2 text-sm font-medium text-[#594f47]">
                {capsule.itemCount} wrapped keepsakes · {members.length} members
              </p>
            </div>

            <div className="flex flex-wrap gap-3">
              {capsule.status === 'OPEN' && capsule.sealAt && (
                <CountdownTimer
                  targetEpochMs={capsule.sealAt}
                  serverOffsetMs={serverOffsetMs}
                  occasionTimezone={capsule.occasionTimezone}
                  label="Auto-Seal Cutoff"
                  onReachZero={() => void refreshAll()}
                />
              )}
              {capsule.status === 'SEALING' && capsule.sealFinalizeAt && (
                <CountdownTimer
                  targetEpochMs={capsule.sealFinalizeAt}
                  serverOffsetMs={serverOffsetMs}
                  occasionTimezone={capsule.occasionTimezone}
                  label="Sealing Vault In"
                  onReachZero={() => void refreshAll()}
                />
              )}
              {(capsule.status === 'SEALED' || capsule.status === 'OPEN') && (
                <CountdownTimer
                  targetEpochMs={capsule.unlockAt}
                  serverOffsetMs={serverOffsetMs}
                  occasionTimezone={capsule.occasionTimezone}
                  label="Next-Year Unlock"
                  onReachZero={() => {
                    void refreshAll();
                    void refreshReveal();
                  }}
                />
              )}
            </div>
          </div>

          {capsule.status === 'SEALING' && (
            <div className="mt-4 flex items-center gap-3 rounded-2xl border border-[#d4a038]/55 bg-[#fdf6e4] px-4 py-3 text-sm font-medium text-[#7c5308]">
              <Clock className="h-5 w-5 shrink-0 text-[#c42336]" />
              <span>
                Finalizing active uploads — the capsule is sealing and will lock
                completely when the timer hits zero!
              </span>
            </div>
          )}

          {capsule.status === 'OPEN' && isHardFull && (
            <div className="mt-4 flex items-center gap-3 rounded-2xl border border-[#c42336]/40 bg-[#fdecee] px-4 py-3 text-sm font-medium text-[#c42336]">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <span>
                Storage limit reached ({formatGigabytes(totalBytes)} / 2.00 GB).
                Delete old items or seal the capsule; new media uploads are
                blocked.
              </span>
            </div>
          )}

          {capsule.status === 'OPEN' && !isHardFull && isSoftWarn && (
            <div className="mt-4 flex items-center gap-3 rounded-2xl border border-[#d4a038]/55 bg-[#fdf6e4] px-4 py-3 text-sm font-medium text-[#7c5308]">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <span>
                Room storage is at {formatGigabytes(totalBytes)} of the 2.00 GB
                capsule limit.
              </span>
            </div>
          )}
        </header>

        {/* Share Kit & Host Controls for OPEN / SEALING */}
        {(capsule.status === 'OPEN' || capsule.status === 'SEALING') && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShareKitExpanded((s) => !s)}
                className="btn-mash btn-paper min-h-[44px] px-4 text-xs"
              >
                <QrCode className="h-4 w-4 text-[#c42336]" />
                {shareKitExpanded
                  ? 'Hide Invite QR & Share Kit'
                  : 'Show Invite QR & Share Kit'}
              </button>

              <button
                type="button"
                onClick={() => void copyWhatsappNudge()}
                className="btn-mash btn-ice min-h-[44px] px-4 text-xs"
              >
                <Copy className="h-4 w-4" />
                {nudgeCopied
                  ? 'Copied WhatsApp Nudge!'
                  : 'Copy WhatsApp Group Nudge'}
              </button>
            </div>

            {shareKitExpanded && (
              <QrCodeCard
                inviteUrl={inviteUrl}
                roomCode={capsule.roomCode}
                hostSecretLink={hostSecretLink}
              />
            )}

            {isHost && capsule.status === 'OPEN' && (
              <div className="paper-card rounded-3xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-[0.16em] text-[#154e34]">
                      Host Controls
                    </h2>
                    <p className="text-xs text-[#594f47]">
                      Extend the submission cutoff or lock the vault early.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleExtendBy(15 * 60_000)}
                      className="btn-mash btn-paper min-h-[44px] px-3.5 text-xs"
                    >
                      +15m
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExtendBy(60 * 60_000)}
                      className="btn-mash btn-paper min-h-[44px] px-3.5 text-xs"
                    >
                      +1h
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExtendBy(24 * 60 * 60_000)}
                      className="btn-mash btn-paper min-h-[44px] px-3.5 text-xs"
                    >
                      +24h
                    </button>
                    {capsule.sealAt !== null && (
                      <button
                        type="button"
                        onClick={() => void handleExtendSeal(null)}
                        className="btn-mash btn-paper min-h-[44px] px-3.5 text-xs"
                      >
                        Manual-only
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={sealingBusy}
                      onClick={() => void handleSealEarly(false)}
                      className="btn-mash btn-cran min-h-[44px] px-4 text-xs"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      {sealingBusy ? 'Sealing...' : 'Seal Capsule Early'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Lifecycle Main Content */}
        {(capsule.status === 'OPEN' || capsule.status === 'SEALING') && (
          <div className="space-y-7">
            <div ref={composerRef} id="composer">
              {me ? (
                capsule.status === 'OPEN' && !isHardFull ? (
                  <KeepsakeComposer
                    capsuleId={capsule.capsuleId}
                    allowedTypes={capsule.settings.allowedTypes}
                    allowPrivateNotes={capsule.settings.allowPrivateNotes}
                    members={members}
                    callerMemberId={me.member.memberId}
                    resolveDisplayName={resolveDisplayName}
                    onSubmitted={async () => {
                      await refreshAll();
                    }}
                  />
                ) : null
              ) : (
                <div className="paper-card relative overflow-hidden rounded-3xl p-6 pt-8 text-center">
                  <div className="ticking-bar" aria-hidden="true" />
                  <p className="bodoni text-2xl font-bold text-[#154e34]">
                    Ready to wrap a memory for next year?
                  </p>
                  <p className="mt-1 text-sm text-[#594f47]">
                    Claim your spot with a name and 4–6 digit PIN—no email or
                    account required.
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-3">
                    {capsule.status === 'OPEN' && (
                      <button
                        type="button"
                        onClick={() => setJoinOpen(true)}
                        className="btn-mash btn-cran text-xs"
                      >
                        Join &amp; Drop a Keepsake
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setReclaimOpen(true)}
                      className="btn-mash btn-spruce text-xs"
                    >
                      Already Joined? Reclaim Spot
                    </button>
                  </div>
                </div>
              )}
            </div>

            {me && (
              <MyDropsPanel
                capsuleId={capsule.capsuleId}
                ownItems={me.ownItems}
                ownPrivateNotes={me.ownPrivateNotes}
                isOpen={capsule.status === 'OPEN'}
                resolveDisplayName={resolveDisplayName}
                onMutated={async () => {
                  await refreshAll();
                }}
              />
            )}

            <section className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-xs font-bold uppercase tracking-[0.16em] text-[#c42336]">
                  Wrapped Keepsakes Vault
                </h2>
                <span className="marker text-2xl text-[#154e34]">
                  Tap an ornament to jiggle!
                </span>
              </div>
              <WrappedKeepsakesFeed
                items={items}
                unlockAt={capsule.unlockAt}
                theme={theme}
                resolveDisplayName={resolveDisplayName}
              />
            </section>
          </div>
        )}

        {capsule.status === 'SEALED' && (
          <section className="paper-card relative overflow-hidden rounded-3xl p-8 pt-10 text-center">
            <div className="ticking-bar" aria-hidden="true" />
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#154e34] text-[#f5d57d] shadow-lg">
              <Lock className="h-8 w-8" />
            </div>
            <h2 className="bodoni mt-4 text-3xl font-bold text-[#154e34]">
              Vault Sealed Until Next Celebration
            </h2>
            <p className="mx-auto mt-2 max-w-xl text-sm text-[#594f47]">
              {capsule.itemCount} wrapped keepsakes are resting safely inside.
              Come back when the countdown reaches zero—or stay on this page to
              watch it unlock live!
            </p>

            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() =>
                  downloadCapsuleIcs({
                    capsuleId: capsule.capsuleId,
                    title: capsule.title,
                    unlockAt: capsule.unlockAt,
                    capsuleUrl: inviteUrl,
                    personalSaveLink: effectiveSaveLink ?? undefined,
                  })
                }
                className="btn-mash btn-cran text-xs"
              >
                <Calendar className="h-4 w-4" />
                Add to Calendar (.ics)
              </button>

              {me ? (
                <button
                  type="button"
                  onClick={() => setSaveSpotOpen(true)}
                  className="btn-mash btn-spruce text-xs"
                >
                  <Sparkles className="h-4 w-4 text-[#f5d57d]" />
                  Save Spot / Email Reminder
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setReclaimOpen(true)}
                  className="btn-mash btn-spruce text-xs"
                >
                  <KeyRound className="h-4 w-4 text-[#f5d57d]" />
                  Reclaim My Spot
                </button>
              )}
            </div>
          </section>
        )}

        {capsule.status === 'UNLOCKED' && revealData && (
          <RevealTabs
            reveal={revealData}
            theme={theme}
            isAuthenticated={me !== null}
            isHost={isHost}
            resolveDisplayName={resolveDisplayName}
            onVote={handleVote}
            onDeleteItem={isHost ? handleHostDeleteRevealedItem : undefined}
            onReclaimClick={() => setReclaimOpen(true)}
          />
        )}

        {/* Group Roster */}
        <RosterAndAliasesPanel
          capsuleId={capsule.capsuleId}
          members={members}
          callerMemberId={me?.member.memberId ?? null}
          aliases={aliases}
          resolveDisplayName={resolveDisplayName}
          onAliasChanged={refreshMe}
        />
      </div>

      {/* Mobile bottom sticky primary action dock (Final 03 spruce pill dock) */}
      <div className="fixed inset-x-0 bottom-3 z-30 flex justify-center px-3 md:hidden">
        <div className="flex w-full max-w-md items-center justify-around gap-1.5 rounded-full bg-[#154e34] p-1.5 shadow-[0_12px_28px_rgba(21,78,52,0.34)]">
          {capsule.status === 'OPEN' && me && (
            <button
              type="button"
              onClick={scrollToComposer}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full bg-[#fffdf8] px-3 text-xs font-bold uppercase tracking-wider text-[#154e34]"
            >
              <PlusCircle className="h-4 w-4 text-[#c42336]" />
              Wrap Keepsake
            </button>
          )}
          {capsule.status === 'OPEN' && !me && (
            <button
              type="button"
              onClick={() => setJoinOpen(true)}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full bg-[#fffdf8] px-3 text-xs font-bold uppercase tracking-wider text-[#154e34]"
            >
              <UserPlus className="h-4 w-4 text-[#c42336]" />
              Join Capsule
            </button>
          )}
          {capsule.status === 'SEALED' && (
            <button
              type="button"
              onClick={() =>
                downloadCapsuleIcs({
                  capsuleId: capsule.capsuleId,
                  title: capsule.title,
                  unlockAt: capsule.unlockAt,
                  capsuleUrl: inviteUrl,
                  personalSaveLink: effectiveSaveLink ?? undefined,
                })
              }
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full bg-[#fffdf8] px-3 text-xs font-bold uppercase tracking-wider text-[#154e34]"
            >
              <Calendar className="h-4 w-4 text-[#c42336]" />
              Calendar (.ics)
            </button>
          )}
          {!me && (
            <button
              type="button"
              onClick={() => setReclaimOpen(true)}
              className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-full px-4 text-xs font-bold uppercase tracking-wider text-[#f7f4ed] hover:bg-white/10"
            >
              <KeyRound className="h-4 w-4" />
              Reclaim
            </button>
          )}
          {me && (
            <button
              type="button"
              onClick={() => setSaveSpotOpen(true)}
              className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-full px-4 text-xs font-bold uppercase tracking-wider text-[#f7f4ed] hover:bg-white/10"
            >
              <Sparkles className="h-4 w-4 text-[#f5d57d]" />
              Save Spot
            </button>
          )}
        </div>
      </div>

      {/* Modals */}
      <JoinCapsuleModal
        open={joinOpen}
        onClose={() => setJoinOpen(false)}
        capsuleId={capsule.capsuleId}
        onJoined={(newLink) => {
          setJoinOpen(false);
          setPersonalSaveLink(newLink);
          setSaveSpotOpen(true);
          void refreshAll();
        }}
      />

      <ReclaimAndResetModal
        open={reclaimOpen}
        onClose={() => setReclaimOpen(false)}
        capsuleId={capsule.capsuleId}
        members={members}
        resolveDisplayName={resolveDisplayName}
        onSuccess={(newLink) => {
          setReclaimOpen(false);
          if (newLink) setPersonalSaveLink(newLink);
          void refreshAll();
        }}
      />

      <SaveSpotModal
        open={saveSpotOpen}
        onClose={() => setSaveSpotOpen(false)}
        capsuleId={capsule.capsuleId}
        slug={capsule.slug}
        title={capsule.title}
        unlockAt={capsule.unlockAt}
        personalSaveLink={effectiveSaveLink}
        hasEmail={me?.member.hasEmail}
        onSaveLinkUpdated={(newLink) => setPersonalSaveLink(newLink)}
        onEmailUpdated={refreshMe}
      />

      {/* Grace Window Modal for Active Uploaders */}
      <ModalDialog
        open={Boolean(graceModal)}
        onClose={() => setGraceModal(null)}
        ariaLabel="Active uploads in progress"
        className="paper-card relative max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto rounded-3xl p-6 pt-8 shadow-2xl"
      >
        {graceModal && (
          <>
            <div className="ticking-bar" aria-hidden="true" />
            <h3 className="bodoni text-2xl font-bold text-[#154e34]">
              Active Uploads in Progress
            </h3>
            <p className="text-sm text-[#594f47]">
              Someone is currently uploading media to this capsule:
            </p>
            {graceModal.activeUploaders.length > 0 && (
              <ul className="list-inside list-disc rounded-2xl border border-[#8bc3db]/50 bg-[#edf5f8] p-3 text-sm font-semibold text-[#154e34]">
                {graceModal.activeUploaders.map((name, idx) => (
                  <li key={`${idx}-${name}`}>{name}</li>
                ))}
              </ul>
            )}
            <p className="text-xs text-[#594f47]">
              Start a 90-second grace window so they can finish uploading before
              the vault seals?
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setGraceModal(null)}
                className="btn-mash btn-paper flex-1 text-xs"
              >
                Wait &amp; Cancel
              </button>
              <button
                type="button"
                disabled={sealingBusy}
                onClick={() => void handleSealEarly(true)}
                className="btn-mash btn-cran flex-1 text-xs"
              >
                Start 90s Grace Seal
              </button>
            </div>
          </>
        )}
      </ModalDialog>
    </FestiveShell>
  );
}

export function CapsuleRoomPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navState = (location.state as RoomLocationState | null) ?? null;

  const [capsuleId, setCapsuleId] = useState<string | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [keyProcessed, setKeyProcessed] = useState(false);
  const [claimedSaveLink, setClaimedSaveLink] = useState<string | null>(null);
  const [keyClaimError, setKeyClaimError] = useState<string | null>(null);

  const claimKeyAndStripUrl = useCallback(async () => {
    const key = searchParams.get('key');
    if (key) {
      const capturedHref = `${window.location.origin}/c/${slug}?key=${encodeURIComponent(key)}`;
      // Strip ?key= synchronously BEFORE claiming so tokens never sit in history or URL bar
      window.history.replaceState(null, '', `/c/${slug}`);
      try {
        await claimTokenOnce(key);
        setClaimedSaveLink(capturedHref);
        setKeyClaimError(null);
      } catch (err) {
        setKeyClaimError(
          err instanceof ApiClientError ? err.message : (err as Error).message,
        );
      }
    }
    setKeyProcessed(true);
  }, [searchParams, slug]);

  useEffect(() => {
    setKeyProcessed(false);
    void claimKeyAndStripUrl();
  }, [claimKeyAndStripUrl]);

  useEffect(() => {
    if (!keyProcessed || !slug) return;
    let cancelled = false;
    setResolveError(null);
    api
      .resolveCapsule(slug)
      .then((res) => {
        if (!cancelled) setCapsuleId(res.capsuleId);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setResolveError(
            err instanceof ApiClientError
              ? err.message
              : 'Capsule not found.',
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [keyProcessed, slug]);

  if (!keyProcessed || (!capsuleId && !resolveError)) {
    return (
      <FestiveShell>
        <div className="mx-auto mt-16 max-w-md px-4 text-center">
          <div className="paper-card rounded-3xl px-6 py-5 text-sm font-medium text-[#154e34]">
            Connecting to capsule room...
          </div>
        </div>
      </FestiveShell>
    );
  }

  if (resolveError || !capsuleId) {
    return (
      <FestiveShell>
        <div className="mx-auto mt-12 flex max-w-md flex-col items-center gap-4 px-4 text-center">
          <p className="text-base font-semibold text-[#c42336]">
            {resolveError ?? 'Capsule room could not be found.'}
          </p>
          <Link to="/" className="btn-mash btn-spruce">
            Back to Home
          </Link>
        </div>
      </FestiveShell>
    );
  }

  return (
    <CapsuleProvider key={capsuleId} capsuleId={capsuleId}>
      <CapsuleRoomContent
        capsuleId={capsuleId}
        initialHostSecretLink={navState?.hostSecretLink ?? null}
        initialOpenShareKit={Boolean(navState?.openShareKit)}
        claimedSaveLink={claimedSaveLink}
        keyClaimError={keyClaimError}
      />
    </CapsuleProvider>
  );
}
