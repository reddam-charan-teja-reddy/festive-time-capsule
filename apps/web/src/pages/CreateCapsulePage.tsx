import {
  type ContributionType,
  ContributionType as ContributionTypes,
  MAX_DROPS_PER_MEMBER_DEFAULT,
  MAX_DROPS_PER_MEMBER_LIMIT,
  MIN_DROPS_PER_MEMBER,
  type ThemePreset,
  ThemePreset as ThemePresets,
} from '@festive/shared';
import {
  ArrowLeft,
  CalendarClock,
  Lock,
  Sparkles,
  Timer,
  UserCheck,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiClientError } from '../api/client.js';
import { triggerConfettiBurst } from '../components/FestiveAtmosphere.js';
import { FestiveShell } from '../components/FestiveShell.js';
import { FESTIVE_THEMES } from '../state/themes.js';
import { saveRecentCapsule } from './HomePage.js';

interface CreateLocationState {
  prefillTitle?: string;
  prefillTheme?: ThemePreset;
  prefillCustomThemeLabel?: string;
}

function toLocalDateTimeInput(epochMs: number): string {
  const d = new Date(epochMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

const CONTRIBUTION_LABELS: Record<ContributionType, string> = {
  PHOTO_SET: 'Photo Sets',
  VOICE: 'Voice Wishes',
  VIDEO: 'Video Wishes',
  PREDICTION: 'Predictions & Trivia',
};

const fieldCls =
  'mt-1.5 min-h-[44px] w-full rounded-xl border border-[#221d1a]/20 bg-white px-3.5 text-sm text-[#221d1a] placeholder:text-[#594f47]/55 focus:border-[#154e34] focus:outline-none focus:ring-2 focus:ring-[#8bc3db]/50';

export function CreateCapsulePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const prefill = (location.state as CreateLocationState | null) ?? null;

  const detectedTz =
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  const now = Date.now();
  const oneYearLater = now + 365 * 24 * 60 * 60 * 1000;
  const oneDayLater = now + 24 * 60 * 60 * 1000;

  const [title, setTitle] = useState(
    prefill?.prefillTitle ?? 'Our Festive Time Capsule',
  );
  const [theme, setTheme] = useState<ThemePreset>(
    prefill?.prefillTheme ?? 'NEW_YEAR_MIDNIGHT',
  );
  const [customThemeLabel, setCustomThemeLabel] = useState(
    prefill?.prefillCustomThemeLabel ?? '',
  );

  // Schedule
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [autoSealEnabled, setAutoSealEnabled] = useState(false);
  const [sealLocal, setSealLocal] = useState(toLocalDateTimeInput(oneDayLater));
  const [unlockLocal, setUnlockLocal] = useState(
    toLocalDateTimeInput(oneYearLater),
  );
  const [occasionTimezone, setOccasionTimezone] = useState(detectedTz);

  // Room rules
  const [allowedTypes, setAllowedTypes] = useState<ContributionType[]>([
    ...ContributionTypes,
  ]);
  const [allowPrivateNotes, setAllowPrivateNotes] = useState(true);
  const [maxDropsInput, setMaxDropsInput] = useState<string>(
    String(MAX_DROPS_PER_MEMBER_DEFAULT),
  );
  const maxDropsPerMember = Math.min(
    MAX_DROPS_PER_MEMBER_LIMIT,
    Math.max(
      MIN_DROPS_PER_MEMBER,
      Number.parseInt(maxDropsInput, 10) || MAX_DROPS_PER_MEMBER_DEFAULT,
    ),
  );
  const [entryPasscode, setEntryPasscode] = useState('');

  // Host identity
  const [hostDisplayName, setHostDisplayName] = useState('');
  const [hostPin, setHostPin] = useState('');
  const [hostAnswerQuestion, setHostAnswerQuestion] = useState(
    'Where did we celebrate together?',
  );
  const [hostAnswerPhrase, setHostAnswerPhrase] = useState('');
  const [hostEmail, setHostEmail] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedThemeConfig = FESTIVE_THEMES[theme];

  const toggleType = (type: ContributionType) => {
    setAllowedTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (allowedTypes.length === 0) {
      setError('Select at least one allowed keepsake type.');
      return;
    }

    const submitNow = Date.now();
    const unlockAt = isDemoMode
      ? submitNow + 65_000
      : new Date(unlockLocal).getTime();

    if (!Number.isFinite(unlockAt)) {
      setError('Please enter a valid unlock date and time.');
      return;
    }

    let sealAt: number | null = null;
    if (!isDemoMode && autoSealEnabled) {
      const parsedSeal = new Date(sealLocal).getTime();
      if (!Number.isFinite(parsedSeal)) {
        setError('Please enter a valid auto-seal date and time.');
        return;
      }
      sealAt = parsedSeal;
    }

    setBusy(true);
    try {
      const res = await api.createCapsule({
        title: title.trim(),
        theme,
        ...(theme === 'CUSTOM'
          ? { customThemeLabel: customThemeLabel.trim() }
          : {}),
        sealAt,
        unlockAt,
        isDemoMode,
        occasionTimezone: occasionTimezone.trim(),
        allowedTypes,
        allowPrivateNotes,
        maxDropsPerMember,
        ...(entryPasscode.trim()
          ? { entryPasscode: entryPasscode.trim() }
          : {}),
        hostDisplayName: hostDisplayName.trim(),
        hostPin: hostPin.trim(),
        hostAnswerQuestion: hostAnswerQuestion.trim(),
        hostAnswerPhrase: hostAnswerPhrase.trim(),
        ...(hostEmail.trim() ? { hostEmail: hostEmail.trim() } : {}),
      });

      saveRecentCapsule({
        capsuleId: res.capsule.capsuleId,
        slug: res.capsule.slug,
        roomCode: res.capsule.roomCode,
        title: res.capsule.title,
        theme: res.capsule.theme,
      });

      triggerConfettiBurst();
      navigate(`/c/${res.capsule.slug}`, {
        state: {
          hostSecretLink: res.hostSecretLink,
          openShareKit: true,
        },
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError((err as Error).message || 'Could not create capsule.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <FestiveShell
      bgClassName={selectedThemeConfig.bgWash}
      rightSlot={
        <Link to="/" className="btn-mash btn-paper min-h-[44px] px-4 text-xs">
          <ArrowLeft className="h-4 w-4" />
          Back to Home
        </Link>
      }
    >
      <div className="mx-auto mt-4 max-w-3xl space-y-6 px-4 sm:px-6">
        <header className="paper-card relative overflow-hidden rounded-3xl p-6 pt-8">
          <div className="ticking-bar" aria-hidden="true" />
          <div className="flex flex-wrap items-center gap-3">
            <span
              className={`rounded-full px-3.5 py-1 text-xs font-bold ${selectedThemeConfig.pillBg} ${selectedThemeConfig.pillText}`}
            >
              {selectedThemeConfig.badge}
            </span>
            <span className="marker text-2xl text-[#c42336]">
              Open a holiday room!
            </span>
          </div>
          <h1 className="bodoni mt-2 text-3xl font-bold text-[#154e34] sm:text-4xl">
            Create a Festive Time Capsule
          </h1>
          <p className="mt-1 text-sm text-[#594f47]">
            {selectedThemeConfig.name} · {selectedThemeConfig.tagline}
          </p>
        </header>

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Section 1: Theme & Title */}
          <section className="paper-card space-y-4 rounded-3xl p-6">
            <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-[#c42336]">
              <Sparkles className="h-4 w-4" />
              1. Capsule Title &amp; Festive Theme
            </h2>

            <div>
              <label
                htmlFor="capsule-title"
                className="block text-sm font-semibold text-[#221d1a]"
              >
                Capsule Title
              </label>
              <input
                id="capsule-title"
                type="text"
                required
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className={fieldCls}
              />
            </div>

            <div>
              <span className="block text-sm font-semibold text-[#221d1a]">
                Theme Preset
              </span>
              <div className="mt-2 grid gap-2.5 sm:grid-cols-3">
                {ThemePresets.map((preset) => {
                  const cfg = FESTIVE_THEMES[preset];
                  const active = theme === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setTheme(preset)}
                      className={`min-h-[56px] rounded-2xl border p-3 text-left transition ${
                        active
                          ? 'border-[#154e34] bg-[#dce8f0]/75 text-[#154e34] shadow-sm ring-2 ring-[#154e34]/20'
                          : 'border-[#221d1a]/12 bg-[#f7f4ed] text-[#221d1a] hover:bg-[#dce8f0]/40'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-bold">
                        <span className="text-sm">{cfg.badge}</span>
                      </div>
                      <div className="mt-0.5 text-xs text-[#594f47]">
                        {cfg.name}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {theme === 'CUSTOM' && (
              <div>
                <label
                  htmlFor="custom-theme-label"
                  className="block text-sm font-semibold text-[#221d1a]"
                >
                  Custom Celebration Label
                </label>
                <input
                  id="custom-theme-label"
                  type="text"
                  required
                  maxLength={60}
                  value={customThemeLabel}
                  onChange={(e) => setCustomThemeLabel(e.target.value)}
                  placeholder="e.g. Diwali Rooftop Reunion 2026"
                  className={fieldCls}
                />
              </div>
            )}
          </section>

          {/* Section 2: Schedule & Demo Mode */}
          <section className="paper-card space-y-4 rounded-3xl p-6">
            <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-[#c42336]">
              <CalendarClock className="h-4 w-4" />
              2. Seal &amp; Unlock Schedule
            </h2>

            <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[#8bc3db]/65 bg-[#edf5f8] p-4">
              <input
                type="checkbox"
                checked={isDemoMode}
                onChange={(e) => setIsDemoMode(e.target.checked)}
                className="mt-1 h-5 w-5 accent-[#154e34]"
              />
              <div>
                <div className="flex items-center gap-1.5 font-bold text-[#154e34]">
                  <Timer className="h-4 w-4 text-[#c42336]" />
                  Demo Test Mode (60s)
                </div>
                <p className="text-xs text-[#594f47]">
                  Unlocks ~65 seconds after creation so you can test wrapping,
                  sealing, and live EventBridge reveal right away.
                </p>
              </div>
            </label>

            {!isDemoMode && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="unlock-at"
                    className="block text-sm font-semibold text-[#221d1a]"
                  >
                    Unlock Date &amp; Time (your local time; shown in room as{' '}
                    {occasionTimezone})
                  </label>
                  <input
                    id="unlock-at"
                    type="datetime-local"
                    required
                    value={unlockLocal}
                    onChange={(e) => setUnlockLocal(e.target.value)}
                    className={fieldCls}
                  />
                </div>

                <div>
                  <label
                    htmlFor="occasion-tz"
                    className="block text-sm font-semibold text-[#221d1a]"
                  >
                    Celebration Timezone (IANA)
                  </label>
                  <input
                    id="occasion-tz"
                    type="text"
                    required
                    value={occasionTimezone}
                    onChange={(e) => setOccasionTimezone(e.target.value)}
                    className={fieldCls}
                  />
                </div>
              </div>
            )}

            {!isDemoMode && (
              <div className="space-y-3 rounded-2xl border border-[#221d1a]/10 bg-[#f7f4ed] p-4">
                <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm font-medium text-[#221d1a]">
                  <input
                    type="checkbox"
                    checked={autoSealEnabled}
                    onChange={(e) => setAutoSealEnabled(e.target.checked)}
                    className="h-4 w-4 accent-[#154e34]"
                  />
                  Schedule an automatic submission cutoff (otherwise Host seals
                  manually)
                </label>

                {autoSealEnabled && (
                  <div>
                    <label
                      htmlFor="seal-at"
                      className="block text-xs font-semibold text-[#594f47]"
                    >
                      Auto-Seal Date &amp; Time (must be before Unlock)
                    </label>
                    <input
                      id="seal-at"
                      type="datetime-local"
                      required
                      value={sealLocal}
                      onChange={(e) => setSealLocal(e.target.value)}
                      className={fieldCls}
                    />
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Section 3: Rules & Optional Passcode */}
          <section className="paper-card space-y-4 rounded-3xl p-6">
            <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-[#c42336]">
              <Lock className="h-4 w-4" />
              3. Room Rules &amp; Optional Entry Passcode
            </h2>

            <div>
              <span className="block text-sm font-semibold text-[#221d1a]">
                Allowed Keepsake Types
              </span>
              <div className="mt-2 flex flex-wrap gap-2">
                {ContributionTypes.map((type) => {
                  const checked = allowedTypes.includes(type);
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => toggleType(type)}
                      className={`min-h-[44px] rounded-full px-4 text-xs font-bold uppercase tracking-wider transition ${
                        checked
                          ? 'bg-[#154e34] text-white shadow-sm'
                          : 'border border-[#221d1a]/15 bg-[#f7f4ed] text-[#594f47]'
                      }`}
                    >
                      {CONTRIBUTION_LABELS[type]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex min-h-[56px] cursor-pointer items-center gap-2.5 rounded-2xl border border-[#221d1a]/12 bg-[#f7f4ed] p-3.5 text-sm font-medium text-[#221d1a]">
                <input
                  type="checkbox"
                  checked={allowPrivateNotes}
                  onChange={(e) => setAllowPrivateNotes(e.target.checked)}
                  className="h-4 w-4 accent-[#154e34]"
                />
                Allow Private Notes (locked per recipient)
              </label>

              <div>
                <label
                  htmlFor="max-drops"
                  className="block text-xs font-semibold text-[#594f47]"
                >
                  Max Drops per Member ({MIN_DROPS_PER_MEMBER}–
                  {MAX_DROPS_PER_MEMBER_LIMIT})
                </label>
                <input
                  id="max-drops"
                  type="number"
                  min={MIN_DROPS_PER_MEMBER}
                  max={MAX_DROPS_PER_MEMBER_LIMIT}
                  value={maxDropsInput}
                  onChange={(e) => setMaxDropsInput(e.target.value)}
                  onBlur={() => setMaxDropsInput(String(maxDropsPerMember))}
                  className={fieldCls}
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="entry-passcode"
                className="block text-sm font-semibold text-[#221d1a]"
              >
                Group Entry Passcode (optional, 4–64 chars)
              </label>
              <input
                id="entry-passcode"
                type="password"
                minLength={4}
                maxLength={64}
                value={entryPasscode}
                onChange={(e) => setEntryPasscode(e.target.value)}
                placeholder="Optional passcode (blank = QR/Code only)"
                className={fieldCls}
              />
            </div>
          </section>

          {/* Section 4: Host Spot & Recovery */}
          <section className="paper-card space-y-4 rounded-3xl p-6">
            <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-[#c42336]">
              <UserCheck className="h-4 w-4" />
              4. Host Identity &amp; PIN Recovery
            </h2>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="host-name"
                  className="block text-sm font-semibold text-[#221d1a]"
                >
                  Your Display Name
                </label>
                <input
                  id="host-name"
                  type="text"
                  required
                  maxLength={40}
                  value={hostDisplayName}
                  onChange={(e) => setHostDisplayName(e.target.value)}
                  placeholder="e.g. Aarav"
                  className={fieldCls}
                />
              </div>

              <div>
                <label
                  htmlFor="host-pin"
                  className="block text-sm font-semibold text-[#221d1a]"
                >
                  Host PIN (4–6 digits)
                </label>
                <input
                  id="host-pin"
                  type="password"
                  inputMode="numeric"
                  pattern="\d{4,6}"
                  required
                  maxLength={6}
                  value={hostPin}
                  onChange={(e) => setHostPin(e.target.value)}
                  placeholder="1234"
                  className={fieldCls}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="host-question"
                  className="block text-sm font-semibold text-[#221d1a]"
                >
                  Recovery Question
                </label>
                <input
                  id="host-question"
                  type="text"
                  required
                  minLength={3}
                  maxLength={160}
                  value={hostAnswerQuestion}
                  onChange={(e) => setHostAnswerQuestion(e.target.value)}
                  className={fieldCls}
                />
              </div>

              <div>
                <label
                  htmlFor="host-answer"
                  className="block text-sm font-semibold text-[#221d1a]"
                >
                  Secret Answer Phrase (3–120 chars)
                </label>
                <input
                  id="host-answer"
                  type="text"
                  required
                  minLength={3}
                  maxLength={120}
                  value={hostAnswerPhrase}
                  onChange={(e) => setHostAnswerPhrase(e.target.value)}
                  placeholder="Used if you lose your PIN"
                  className={fieldCls}
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="host-email"
                className="block text-sm font-semibold text-[#221d1a]"
              >
                Unlock Reminder Email (optional)
              </label>
              <input
                id="host-email"
                type="email"
                value={hostEmail}
                onChange={(e) => setHostEmail(e.target.value)}
                placeholder="you@example.com"
                className={fieldCls}
              />
            </div>
          </section>

          {error && (
            <div
              role="alert"
              className="rounded-2xl border border-[#c42336]/35 bg-[#fdecee] px-4 py-3 text-sm font-medium text-[#c42336]"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="btn-mash btn-cran min-h-[52px] w-full text-sm"
          >
            {busy ? 'Creating Capsule Room...' : 'Open Festive Capsule Room'}
          </button>
        </form>
      </div>
    </FestiveShell>
  );
}
