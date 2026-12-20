import type {
  OracleLeaderboardEntry,
  SampleCapsuleResponse,
  VoteVerdict,
} from '@festive/shared';
import { ArrowLeft, KeyRound, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import robinSpotImg from '../assets/robin-spot.jpg';
import { triggerConfettiBurst } from '../components/FestiveAtmosphere.js';
import { FestiveShell } from '../components/FestiveShell.js';
import { ModalDialog } from '../components/ModalDialog.js';
import { RevealTabs } from '../components/RevealTabs.js';
import { FESTIVE_THEMES } from '../state/themes.js';

function recomputeLeaderboard(
  sample: SampleCapsuleResponse,
): OracleLeaderboardEntry[] {
  const tally = new Map<string, { spotOn: number; total: number }>();
  for (const item of sample.items) {
    if (item.type !== 'PREDICTION') continue;
    const entry = tally.get(item.authorMemberId) ?? { spotOn: 0, total: 0 };
    entry.spotOn += item.spotOnCount;
    entry.total += item.spotOnCount + item.notEvenCloseCount;
    tally.set(item.authorMemberId, entry);
  }
  const memberNames = new Map(
    sample.members.map((m) => [m.memberId, m.displayName]),
  );
  return Array.from(tally.entries())
    .map(([memberId, counts]) => ({
      memberId,
      displayName: memberNames.get(memberId) ?? 'Friend',
      spotOnVotes: counts.spotOn,
      totalVotes: counts.total,
    }))
    .sort((a, b) => b.spotOnVotes - a.spotOnVotes);
}

export function SampleRevealPage() {
  const [sample, setSample] = useState<SampleCapsuleResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sampleUnlocked, setSampleUnlocked] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);

  useEffect(() => {
    if (!pinModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPinModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pinModalOpen]);

  useEffect(() => {
    let cancelled = false;
    api
      .getSampleCapsule()
      .then((res) => {
        if (!cancelled) setSample(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <FestiveShell>
        <div className="mx-auto mt-16 max-w-md px-4 text-center">
          <div className="paper-card rounded-3xl px-6 py-5 text-sm font-medium text-[#154e34]">
            Loading Sample Revealed Capsule...
          </div>
        </div>
      </FestiveShell>
    );
  }

  if (error || !sample) {
    return (
      <FestiveShell>
        <div className="mx-auto mt-12 flex max-w-md flex-col items-center gap-4 px-4 text-center">
          <p className="font-semibold text-[#c42336]">
            {error ?? 'Could not load the sample capsule.'}
          </p>
          <Link to="/" className="btn-mash btn-spruce">
            Back to Home
          </Link>
        </div>
      </FestiveShell>
    );
  }

  const theme = FESTIVE_THEMES[sample.capsule.theme];
  const memberNameMap = new Map(
    sample.members.map((m) => [m.memberId, m.displayName]),
  );

  const handleSampleVote = async (itemId: string, verdict: VoteVerdict) => {
    setSample((prev) => {
      if (!prev) return prev;
      const nextItems = prev.items.map((item) => {
        if (item.itemId !== itemId) return item;
        let spotOnCount = item.spotOnCount;
        let notEvenCloseCount = item.notEvenCloseCount;
        if (item.myVote === verdict) return item;
        if (item.myVote === 'SPOT_ON') spotOnCount = Math.max(0, spotOnCount - 1);
        if (item.myVote === 'NOT_EVEN_CLOSE') {
          notEvenCloseCount = Math.max(0, notEvenCloseCount - 1);
        }
        if (verdict === 'SPOT_ON') spotOnCount += 1;
        if (verdict === 'NOT_EVEN_CLOSE') notEvenCloseCount += 1;
        return {
          ...item,
          myVote: verdict,
          spotOnCount,
          notEvenCloseCount,
        };
      });
      const updated = { ...prev, items: nextItems };
      return {
        ...updated,
        oracleLeaderboard: recomputeLeaderboard(updated),
      };
    });
  };

  const submitSamplePin = (e: React.FormEvent) => {
    e.preventDefault();
    if (pinInput.trim() === sample.demoCredentials.samplePin) {
      setSampleUnlocked(true);
      setPinModalOpen(false);
      setPinError(null);
      triggerConfettiBurst();
    } else {
      setPinError(
        `Try the demo PIN "${sample.demoCredentials.samplePin}" to unlock ${sample.demoCredentials.sampleRecipientName}'s sample note.`,
      );
    }
  };

  return (
    <FestiveShell
      bgClassName={theme.bgWash}
      rightSlot={
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/" className="btn-mash btn-paper min-h-[44px] px-3.5 text-xs">
            <ArrowLeft className="h-4 w-4" />
            Back to Home
          </Link>
          <Link to="/create" className="btn-mash btn-cran min-h-[44px] px-4 text-xs">
            <Sparkles className="h-4 w-4" />
            Create Your Own Capsule
          </Link>
        </div>
      }
    >
      <div className="mx-auto mt-3 max-w-[1180px] space-y-6 px-3.5 sm:px-7">
        {/* Read-only demo banner */}
        <div className="flex flex-col gap-3 rounded-3xl border border-[#8bc3db]/60 bg-[#edf5f8] px-5 py-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <img
              src={robinSpotImg}
              alt=""
              className="robin-img hidden h-12 w-12 sm:block"
            />
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#c42336]">
                Sample Revealed Capsule (Client-Only Sandbox)
              </p>
              <p className="mt-0.5 text-xs text-[#594f47] sm:text-sm">
                Try Story Mode, TV Projector View, Prediction voting, or unlock{' '}
                <strong className="text-[#154e34]">
                  {sample.demoCredentials.sampleRecipientName}
                </strong>
                &apos;s Private Note with demo PIN{' '}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono font-bold text-[#c42336]">
                  {sample.demoCredentials.samplePin}
                </code>
                .
              </p>
            </div>
          </div>
          {!sampleUnlocked && (
            <button
              type="button"
              onClick={() => setPinModalOpen(true)}
              className="btn-mash btn-spruce shrink-0 px-4 text-xs"
            >
              <KeyRound className="h-4 w-4 text-[#f5d57d]" />
              Unlock Sample Note (PIN: {sample.demoCredentials.samplePin})
            </button>
          )}
        </div>

        <header className="paper-card relative overflow-hidden rounded-3xl p-6 pt-8">
          <div className="ticking-bar" aria-hidden="true" />
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            <span
              className={`rounded-full px-3 py-1 ${theme.pillBg} ${theme.pillText}`}
            >
              {theme.badge} · {theme.name}
            </span>
            <span className="rounded-full bg-[#c42336] px-3 py-1 uppercase tracking-wider text-white">
              UNLOCKED DEMO
            </span>
          </div>
          <h1 className="bodoni mt-2.5 text-3xl font-bold text-[#154e34] sm:text-4xl">
            {sample.capsule.title}
          </h1>
          <p className="mt-1 text-sm font-medium text-[#594f47]">
            {sample.items.length} revealed keepsakes · {sample.members.length}{' '}
            group members
          </p>
        </header>

        <RevealTabs
          reveal={sample}
          theme={theme}
          isAuthenticated={sampleUnlocked}
          resolveDisplayName={(id) => memberNameMap.get(id) ?? 'Friend'}
          onVote={handleSampleVote}
          sampleUnlockAction={() => setPinModalOpen(true)}
        />
      </div>

      <ModalDialog
        open={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        ariaLabel="Unlock sample private note"
        className="paper-card relative max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-3xl p-6 pt-8 shadow-2xl"
      >
        <div className="ticking-bar" aria-hidden="true" />
        <button
          type="button"
          aria-label="Close sample PIN modal"
          onClick={() => setPinModalOpen(false)}
          className="absolute right-4 top-4 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full hover:bg-[#dce8f0]/60"
        >
          <X className="h-4 w-4" />
        </button>
        <h2 className="bodoni pr-10 text-xl font-bold text-[#154e34]">
          Unlock {sample.demoCredentials.sampleRecipientName}&apos;s Sample
          Note
        </h2>
        <p className="mt-1 text-xs text-[#594f47]">
          Enter demo PIN{' '}
          <code className="font-mono font-bold text-[#c42336]">
            {sample.demoCredentials.samplePin}
          </code>{' '}
          to preview a recipient-locked Private Note locally.
        </p>
        <form onSubmit={submitSamplePin} className="mt-4 space-y-3">
          <input
            type="password"
            inputMode="numeric"
            aria-label="Demo PIN"
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder={sample.demoCredentials.samplePin}
            className="min-h-[44px] w-full rounded-xl border border-[#221d1a]/20 bg-white px-4 text-sm text-[#221d1a]"
          />
          {pinError && (
            <p className="text-xs font-medium text-[#c42336]">{pinError}</p>
          )}
          <button type="submit" className="btn-mash btn-cran w-full text-xs">
            Unlock Private Note
          </button>
        </form>
      </ModalDialog>
    </FestiveShell>
  );
}
