import {
  isValidRoomCode,
  normalizeRoomCode,
  type ThemePreset,
} from '@festive/shared';
import {
  ArrowRight,
  Compass,
  QrCode,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, ApiClientError } from '../api/client.js';
import heroDioramaImg from '../assets/hero-liberty-papercraft.jpg';
import robinSpotImg from '../assets/robin-spot.jpg';
import { triggerConfettiBurst } from '../components/FestiveAtmosphere.js';
import { FestiveShell } from '../components/FestiveShell.js';
import {
  parseScannedCapsuleTarget,
  QrScannerModal,
} from '../components/QrScannerModal.js';
import { FESTIVE_THEMES } from '../state/themes.js';

export const RECENT_CAPSULES_STORAGE_KEY = 'festive_recent_capsules';

export interface RecentCapsuleEntry {
  capsuleId: string;
  slug: string;
  roomCode?: string;
  title: string;
  theme: ThemePreset;
}

export function loadRecentCapsules(): RecentCapsuleEntry[] {
  try {
    const raw = window.localStorage.getItem(RECENT_CAPSULES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentCapsuleEntry =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as RecentCapsuleEntry).capsuleId === 'string' &&
        typeof (item as RecentCapsuleEntry).slug === 'string' &&
        typeof (item as RecentCapsuleEntry).title === 'string',
    );
  } catch {
    return [];
  }
}

export function saveRecentCapsule(entry: RecentCapsuleEntry): void {
  try {
    const current = loadRecentCapsules().filter(
      (c) => c.capsuleId !== entry.capsuleId,
    );
    const next = [entry, ...current].slice(0, 6);
    window.localStorage.setItem(
      RECENT_CAPSULES_STORAGE_KEY,
      JSON.stringify(next),
    );
  } catch {
    // Ignore storage errors
  }
}

export function removeRecentCapsule(capsuleId: string): RecentCapsuleEntry[] {
  const next = loadRecentCapsules().filter((c) => c.capsuleId !== capsuleId);
  try {
    window.localStorage.setItem(
      RECENT_CAPSULES_STORAGE_KEY,
      JSON.stringify(next),
    );
  } catch {
    // Ignore
  }
  return next;
}

const SHOWCASE_PRESETS: ThemePreset[] = [
  'CHRISTMAS_HEARTH',
  'NEW_YEAR_MIDNIGHT',
  'LOHRI_BONFIRE',
  'PONGAL_HARVEST',
];

export function HomePage() {
  const navigate = useNavigate();
  const [roomCode, setRoomCode] = useState('');
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [recentCapsules, setRecentCapsules] = useState<RecentCapsuleEntry[]>(
    [],
  );

  useEffect(() => {
    setRecentCapsules(loadRecentCapsules());
  }, []);

  const handleResolveAndNavigate = async (codeOrSlug: string) => {
    setBusy(true);
    setLookupError(null);
    try {
      const resolved = await api.resolveCapsule(codeOrSlug);
      saveRecentCapsule({
        capsuleId: resolved.capsuleId,
        slug: resolved.slug,
        title: resolved.title,
        theme: resolved.theme,
      });
      navigate(`/c/${resolved.slug}`);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setLookupError(err.message);
      } else {
        setLookupError('Could not find a capsule matching that code.');
      }
    } finally {
      setBusy(false);
    }
  };

  const submitRoomCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeRoomCode(roomCode);
    if (!isValidRoomCode(normalized)) {
      setLookupError(
        'Enter a valid 6-character Room Code (letters & digits 2-9, excluding I/O/0/1).',
      );
      return;
    }
    await handleResolveAndNavigate(normalized);
  };

  const handleQrDetected = async (raw: string) => {
    setScannerOpen(false);
    const parsed = parseScannedCapsuleTarget(raw);
    if (!parsed) {
      setLookupError('Scanned QR code is not a valid capsule invite.');
      return;
    }
    if (parsed.type === 'SLUG') {
      navigate(`/c/${parsed.slug}`);
      return;
    }
    setRoomCode(parsed.code);
    await handleResolveAndNavigate(parsed.code);
  };

  return (
    <FestiveShell>
      <div className="mx-auto mt-3 max-w-[1340px] px-3 sm:px-7">
        {/* Arched Paper-Craft Diorama Stage */}
        <section
          className="diorama-panel"
          style={{ backgroundImage: `url(${heroDioramaImg})` }}
        >
          <div className="diorama-copy">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#8bc3db] px-3.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.16em] text-[#221d1a]">
              <Sparkles className="h-3.5 w-3.5 text-[#154e34]" />
              Snowing · No Sign-Ups
            </span>

            <h1 className="hero-h1">
              Save tonight&rsquo;s <em>joy</em> until midnight.
            </h1>

            <p className="mb-6 max-w-[460px] text-[15.5px] leading-[1.58] text-[#594f47] sm:text-[16.5px]">
              Collect fireside Polaroids, countdown voice wishes, 2027 dares,
              and private letters—then unwrap everything together next New
              Year&rsquo;s.
            </p>

            <div className="flex flex-wrap gap-3">
              <Link
                to="/create"
                onClick={(e) => triggerConfettiBurst(e)}
                className="btn-mash btn-cran"
              >
                ✦ Start a Festive Capsule
                <ArrowRight className="h-4 w-4" />
              </Link>

              <Link to="/sample" className="btn-mash btn-spruce">
                <Compass className="h-4 w-4 text-[#f5d57d]" />
                Explore Sample Revealed Capsule
              </Link>
            </div>
          </div>
        </section>

        {/* Asymmetrical Sill Duo Overlapping Bottom of Panorama */}
        <div className="sill-duo">
          <button
            type="button"
            onClick={(e) => triggerConfettiBurst(e)}
            className="robin-note-slip w-full text-left"
          >
            <img src={robinSpotImg} alt="" className="robin-img h-16 w-16" />
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#c42336]">
                Holiday Express
              </div>
              <div className="marker text-[28px] leading-none text-[#154e34]">
                Sealed till Jan 1, 2027!
              </div>
            </div>
          </button>

          <div className="ticking-pass">
            <div className="ticking-bar" aria-hidden="true" />
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#c42336]">
                Admit One To Party
              </span>
              <span className="marker text-2xl leading-none text-[#154e34]">
                Enter code!
              </span>
            </div>

            <form
              onSubmit={submitRoomCode}
              className="mt-2.5 flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={roomCode}
                onChange={(e) => {
                  setRoomCode(e.target.value.toUpperCase());
                  if (lookupError) setLookupError(null);
                }}
                maxLength={8}
                placeholder="NOEL26"
                aria-label="Room Code"
                className="min-h-[46px] min-w-[120px] flex-1 border border-[#221d1a]/20 bg-white px-3 text-base font-bold uppercase tracking-[0.2em] text-[#221d1a] placeholder:tracking-normal placeholder:text-[#594f47]/45 focus:border-[#154e34] focus:outline-none"
              />
              <div className="flex w-full gap-2 sm:w-auto">
                <button
                  type="submit"
                  disabled={busy}
                  className="btn-mash btn-spruce flex-1 px-4 text-xs sm:flex-initial"
                >
                  {busy ? 'Opening...' : 'Enter Room'}
                </button>
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  aria-label="Scan QR"
                  className="btn-mash btn-ice px-3.5 text-xs"
                >
                  <QrCode className="h-4 w-4" />
                  QR
                </button>
              </div>
            </form>

            {lookupError && (
              <p
                role="alert"
                className="mt-2.5 text-xs font-semibold text-[#c42336]"
              >
                {lookupError}
              </p>
            )}
          </div>
        </div>

        {/* Recent Rooms on This Device */}
        {recentCapsules.length > 0 && (
          <section className="mx-auto mt-10 max-w-[1060px] px-2 sm:px-5">
            <div className="paper-card rounded-3xl p-5">
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#c42336]">
                Recent Rooms on This Device
              </p>
              <div className="mt-3 flex flex-wrap gap-2.5">
                {recentCapsules.map((rc) => {
                  const preset =
                    FESTIVE_THEMES[rc.theme] ?? FESTIVE_THEMES.CUSTOM;
                  return (
                    <div
                      key={rc.capsuleId}
                      className="inline-flex max-w-full items-center rounded-2xl border border-[#221d1a]/12 bg-[#f7f4ed] text-sm shadow-sm"
                    >
                      <Link
                        to={`/c/${rc.slug}`}
                        className="inline-flex min-h-[44px] min-w-0 items-center gap-2 px-3.5 font-semibold text-[#154e34] no-underline hover:text-[#c42336]"
                      >
                        <span className="shrink-0">{preset.badge}</span>
                        <span className="truncate">{rc.title}</span>
                      </Link>
                      <button
                        type="button"
                        aria-label={`Remove ${rc.title} from recent rooms`}
                        onClick={() =>
                          setRecentCapsules(removeRecentCapsule(rc.capsuleId))
                        }
                        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-r-2xl border-l border-[#221d1a]/10 text-[#594f47] hover:bg-[#dce8f0]/60 hover:text-[#c42336]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* How It Works */}
        <section className="mx-auto mt-12 max-w-[1060px] px-2 sm:px-5">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="bodoni text-2xl font-medium text-[#154e34] sm:text-3xl">
              How the <em className="text-[#c42336] italic">Jubilee</em> Works
            </h2>
            <span className="marker text-2xl text-[#511a39]">
              Three easy steps!
            </span>
          </div>

          <div className="grid gap-5 md:grid-cols-3">
            {[
              {
                num: '01',
                tag: 'Open the Room',
                desc: 'Pick your holiday theme, set an optional submission cutoff, and choose next year’s unlock bell.',
                accent: 'bg-[#c42336] text-white',
              },
              {
                num: '02',
                tag: 'Wrap Memories',
                desc: 'Friends scan the table QR code to drop Polaroid stacks, voice toasts, videos, dares, and private letters.',
                accent: 'bg-[#154e34] text-white',
              },
              {
                num: '03',
                tag: 'Vault & Reveal',
                desc: 'Everything stays tucked inside wrapped ornaments until reveal day—then play Story Mode and crown the Oracle!',
                accent: 'bg-[#8bc3db] text-[#221d1a]',
              },
            ].map((step) => (
              <div
                key={step.num}
                className="paper-card relative overflow-hidden rounded-3xl p-5 pt-6"
              >
                <div className="ticking-bar" aria-hidden="true" />
                <span
                  className={`inline-block rounded-full px-3 py-0.5 text-[10px] font-bold uppercase tracking-[0.16em] ${step.accent}`}
                >
                  Step {step.num}
                </span>
                <h3 className="bodoni mt-3 text-xl font-bold text-[#154e34]">
                  {step.tag}
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#594f47]">
                  {step.desc}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Festive Capsule Themes */}
        <section className="mx-auto mt-12 max-w-[1060px] px-2 sm:px-5">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="bodoni text-2xl font-medium text-[#154e34] sm:text-3xl">
              Festive Capsule <em className="text-[#c42336] italic">Themes</em>
            </h2>
            <span className="text-xs font-bold uppercase tracking-[0.16em] text-[#594f47]">
              Tap any preset to start
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {SHOWCASE_PRESETS.map((presetKey) => {
              const t = FESTIVE_THEMES[presetKey];
              return (
                <Link
                  key={presetKey}
                  to="/create"
                  state={{ prefillTheme: presetKey }}
                  className="paper-card group relative overflow-hidden rounded-3xl p-5 no-underline transition hover:-translate-y-1"
                >
                  <span
                    className={`inline-block rounded-full px-3 py-1 text-xs font-bold ${t.pillBg} ${t.pillText}`}
                  >
                    {t.badge}
                  </span>
                  <div className="bodoni mt-3 text-xl font-bold text-[#154e34] group-hover:text-[#c42336]">
                    {t.name}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[#594f47]">
                    {t.tagline}
                  </p>
                </Link>
              );
            })}
          </div>
        </section>
      </div>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleQrDetected}
      />
    </FestiveShell>
  );
}
