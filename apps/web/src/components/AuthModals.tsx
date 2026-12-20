import type { RosterMemberStub } from '@festive/shared';
import { KeyRound, Lock, ShieldAlert, UserCheck, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, ApiClientError } from '../api/client.js';
import { triggerConfettiBurst } from './FestiveAtmosphere.js';
import { ModalDialog } from './ModalDialog.js';

function useLockoutCountdown() {
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const t = window.setInterval(() => {
      setSecondsLeft((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [secondsLeft]);

  return { secondsLeft, startCountdown: setSecondsLeft };
}

const inputCls =
  'mt-1 min-h-[44px] w-full rounded-xl border border-[#221d1a]/20 bg-white px-3.5 text-sm text-[#221d1a] placeholder:text-[#594f47]/60 focus:border-[#154e34] focus:outline-none focus:ring-2 focus:ring-[#8bc3db]/50';

export function PasscodeGate({
  capsuleId,
  title,
  onCleared,
}: {
  capsuleId: string;
  title: string;
  onCleared: () => void;
}) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { secondsLeft, startCountdown } = useLockoutCountdown();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.verifyPasscode(capsuleId, passcode);
      onCleared();
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.details?.retryAfterSec) {
          startCountdown(err.details.retryAfterSec);
        }
        setError(
          err.details?.attemptsRemaining !== undefined
            ? `${err.message} (${err.details.attemptsRemaining} attempts left)`
            : err.message,
        );
      } else {
        setError((err as Error).message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="paper-card relative mx-auto max-w-md overflow-hidden rounded-3xl p-6 pt-8">
      <div className="ticking-bar" aria-hidden="true" />
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#dce8f0] text-[#154e34]">
        <Lock className="h-7 w-7" />
      </div>
      <h2 className="bodoni mt-4 text-center text-2xl font-bold text-[#154e34]">
        {title}
      </h2>
      <p className="mt-1 text-center text-sm text-[#594f47]">
        Enter the group entry passcode to step inside this capsule room.
      </p>
      <form onSubmit={submit} className="mt-5 space-y-3">
        <input
          type="password"
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
          placeholder="Entry passcode"
          required
          className={inputCls}
        />
        {error && (
          <p className="text-xs font-medium text-[#c42336]">
            {error}
            {secondsLeft > 0 ? ` — Try again in ${secondsLeft}s` : ''}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || secondsLeft > 0}
          className="btn-mash btn-spruce w-full"
        >
          {secondsLeft > 0
            ? `Locked (${secondsLeft}s)`
            : busy
              ? 'Checking...'
              : 'Enter Room'}
        </button>
      </form>
    </div>
  );
}

export function JoinCapsuleModal({
  open,
  onClose,
  capsuleId,
  onJoined,
}: {
  open: boolean;
  onClose: () => void;
  capsuleId: string;
  onJoined: (personalSaveLink: string) => void;
}) {
  const [displayName, setDisplayName] = useState('');
  const [pin, setPin] = useState('');
  const [answerQuestion, setAnswerQuestion] = useState('');
  const [answerPhrase, setAnswerPhrase] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setDisplayName('');
      setPin('');
      setAnswerQuestion('');
      setAnswerPhrase('');
      setEmail('');
      setError(null);
    }
  }, [open]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = displayName.trim();
    const trimmedQuestion = answerQuestion.trim();
    const trimmedPhrase = answerPhrase.trim();
    if (!trimmedName || !trimmedQuestion || !trimmedPhrase) {
      setError('Display name, recovery question, and answer phrase are required.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.joinCapsule(capsuleId, {
        displayName: trimmedName,
        pin: pin.trim(),
        answerQuestion: trimmedQuestion,
        answerPhrase: trimmedPhrase,
        ...(email.trim() ? { email: email.trim() } : {}),
      });
      setDisplayName('');
      setPin('');
      setAnswerQuestion('');
      setAnswerPhrase('');
      setEmail('');
      triggerConfettiBurst();
      onJoined(res.personalSaveLink);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      ariaLabel="Join capsule"
      className="paper-card relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl p-6 pt-7 shadow-2xl"
    >
      <div className="ticking-bar" aria-hidden="true" />
      <div className="flex items-center justify-between gap-2">
        <h2 className="bodoni text-2xl font-bold text-[#154e34]">
          Join This Capsule
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close join dialog"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full hover:bg-[#dce8f0]/60"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label className="text-xs font-semibold text-[#594f47]">
              Your Display Name
            </label>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Priya"
              required
              className={inputCls}
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#594f47]">
              Personal PIN (4–6 digits)
            </label>
            <input
              type="password"
              inputMode="numeric"
              pattern="\d{4,6}"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="1234"
              required
              className={inputCls}
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#594f47]">
              Recovery Question (if you forget PIN)
            </label>
            <input
              value={answerQuestion}
              onChange={(e) => setAnswerQuestion(e.target.value)}
              placeholder="e.g. Childhood street or pet?"
              required
              minLength={3}
              className={inputCls}
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#594f47]">
              Recovery Answer Phrase (min 3 chars)
            </label>
            <input
              value={answerPhrase}
              onChange={(e) => setAnswerPhrase(e.target.value)}
              placeholder="e.g. Maple Drive"
              required
              minLength={3}
              className={inputCls}
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#594f47]">
              Optional Unlock Reminder Email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="priya@example.com"
              className={inputCls}
            />
          </div>
          {error && (
            <p className="text-xs font-medium text-[#c42336]">{error}</p>
          )}
          <button
            type="submit"
            disabled={busy}
            className="btn-mash btn-cran mt-2 w-full"
          >
            {busy ? 'Joining...' : 'Claim My Spot'}
          </button>
        </form>
    </ModalDialog>
  );
}

export function ReclaimAndResetModal({
  open,
  onClose,
  capsuleId,
  members,
  resolveDisplayName,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  capsuleId: string;
  members: RosterMemberStub[];
  resolveDisplayName: (memberId: string) => string;
  onSuccess: (newSaveLink?: string) => void;
}) {
  const nonHostMembers = members.filter((m) => m.role !== 'HOST');
  const [selectedTarget, setSelectedTarget] = useState<string>('HOST');
  const [mode, setMode] = useState<'PIN' | 'FORGOT'>('PIN');
  const [pin, setPin] = useState('');
  const [question, setQuestion] = useState<string | null>(null);
  const [answerPhrase, setAnswerPhrase] = useState('');
  const [newPin, setNewPin] = useState('');
  const [rotateToken, setRotateToken] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lockoutsByTarget, setLockoutsByTarget] = useState<Record<string, number>>({});
  const targetKey = `${selectedTarget}:${mode}`;
  const secondsLeft = Math.max(
    0,
    Math.ceil(((lockoutsByTarget[targetKey] ?? 0) - Date.now()) / 1000),
  );
  const [, setTick] = useState(0);

  useEffect(() => {
    const expiry = lockoutsByTarget[targetKey] ?? 0;
    if (expiry <= Date.now()) return;
    const t = window.setInterval(() => {
      setTick((n) => n + 1);
    }, 1000);
    return () => clearInterval(t);
  }, [lockoutsByTarget, targetKey]);

  const startCountdown = (sec: number) => {
    setLockoutsByTarget((prev) => ({
      ...prev,
      [targetKey]: Date.now() + sec * 1000,
    }));
  };

  useEffect(() => {
    if (!open) {
      setSelectedTarget('HOST');
      setMode('PIN');
      setQuestion(null);
      setPin('');
      setAnswerPhrase('');
      setNewPin('');
      setError(null);
    }
  }, [open]);

  const loadQuestion = async () => {
    setError(null);
    setBusy(true);
    try {
      const res =
        selectedTarget === 'HOST'
          ? await api.getHostRecoveryQuestion(capsuleId)
          : await api.getMemberRecoveryQuestion(capsuleId, selectedTarget);
      setQuestion(res.answerQuestion);
      setMode('FORGOT');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submitPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (selectedTarget === 'HOST') {
        await api.hostAuth(capsuleId, pin);
      } else {
        await api.reclaimMember(capsuleId, selectedTarget, pin);
      }
      setPin('');
      onSuccess();
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.details?.retryAfterSec) startCountdown(err.details.retryAfterSec);
        setError(
          err.details?.attemptsRemaining !== undefined
            ? `${err.message} (${err.details.attemptsRemaining} attempts left)`
            : err.message,
        );
      } else {
        setError((err as Error).message);
      }
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (selectedTarget === 'HOST') {
        const res = await api.hostResetPin(capsuleId, {
          answerPhrase,
          newPin,
          rotateToken,
        });
        setAnswerPhrase('');
        setNewPin('');
        onSuccess(res.hostSecretLink);
      } else {
        const res = await api.memberResetPin(capsuleId, {
          memberId: selectedTarget,
          answerPhrase,
          newPin,
          rotateToken,
        });
        setAnswerPhrase('');
        setNewPin('');
        onSuccess(res.personalSaveLink);
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.details?.retryAfterSec) startCountdown(err.details.retryAfterSec);
        setError(
          err.details?.attemptsRemaining !== undefined
            ? `${err.message} (${err.details.attemptsRemaining} attempts left)`
            : err.message,
        );
      } else {
        setError((err as Error).message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      ariaLabel="Reclaim your spot"
      className="paper-card relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl p-6 pt-7 shadow-2xl"
    >
      <div className="ticking-bar" aria-hidden="true" />
      <div className="flex items-center justify-between gap-2">
        <h2 className="bodoni flex items-center gap-2 text-2xl font-bold text-[#154e34]">
          <UserCheck className="h-5 w-5 text-[#c42336]" />
          Reclaim Your Spot
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close reclaim dialog"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full hover:bg-[#dce8f0]/60"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

        <div className="mt-4">
          <label className="block text-xs font-semibold text-[#594f47]">
            Who are you?
          </label>
          <select
            value={selectedTarget}
            onChange={(e) => {
              setSelectedTarget(e.target.value);
              setMode('PIN');
              setError(null);
            }}
            className={inputCls}
          >
            <option value="HOST">Host</option>
            {nonHostMembers.map((m) => (
              <option key={m.memberId} value={m.memberId}>
                {resolveDisplayName(m.memberId)}
              </option>
            ))}
          </select>
        </div>

        {mode === 'PIN' ? (
          <form onSubmit={submitPin} className="mt-4 space-y-3">
            <div>
              <label className="block text-xs font-semibold text-[#594f47]">
                Enter your 4–6 digit PIN
              </label>
              <input
                type="password"
                inputMode="numeric"
                pattern="\d{4,6}"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                required
                className={inputCls}
              />
            </div>

            {error && (
              <p className="flex items-center gap-1.5 text-xs font-medium text-[#c42336]">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                {error}
                {secondsLeft > 0 ? ` (${secondsLeft}s)` : ''}
              </p>
            )}

            <button
              type="submit"
              disabled={busy || secondsLeft > 0}
              className="btn-mash btn-spruce w-full"
            >
              {secondsLeft > 0
                ? `Locked (${secondsLeft}s)`
                : busy
                  ? 'Verifying...'
                  : 'Unlock My Spot'}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={loadQuestion}
              className="min-h-[44px] w-full text-center text-xs font-semibold text-[#c42336] underline disabled:opacity-60"
            >
              Forgot PIN? Use Recovery Answer Phrase
            </button>
          </form>
        ) : (
          <form onSubmit={submitReset} className="mt-4 space-y-3">
            <div className="rounded-2xl border border-[#8bc3db]/50 bg-[#edf5f8] p-3 text-xs text-[#221d1a]">
              <div className="font-bold text-[#154e34]">Recovery Question:</div>
              <div className="mt-0.5">{question ?? 'Loading...'}</div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#594f47]">
                Answer Phrase
              </label>
              <input
                value={answerPhrase}
                onChange={(e) => setAnswerPhrase(e.target.value)}
                required
                className={inputCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#594f47]">
                New PIN (4–6 digits)
              </label>
              <input
                type="password"
                inputMode="numeric"
                pattern="\d{4,6}"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                required
                className={inputCls}
              />
            </div>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-xs text-[#594f47]">
              <input
                type="checkbox"
                checked={rotateToken}
                onChange={(e) => setRotateToken(e.target.checked)}
                className="h-4 w-4 accent-[#154e34]"
              />
              Also issue a fresh Personal Save Link
            </label>
            {error && (
              <p className="text-xs font-medium text-[#c42336]">
                {error}
                {secondsLeft > 0 ? ` (${secondsLeft}s)` : ''}
              </p>
            )}
            <button
              type="submit"
              disabled={busy || secondsLeft > 0}
              className="btn-mash btn-cran w-full"
            >
              <KeyRound className="h-4 w-4" />
              {secondsLeft > 0 ? `Locked (${secondsLeft}s)` : 'Reset PIN & Sign In'}
            </button>
            <button
              type="button"
              onClick={() => setMode('PIN')}
              className="min-h-[44px] w-full text-center text-xs text-[#594f47] underline"
            >
              Back to PIN sign-in
            </button>
          </form>
        )}
    </ModalDialog>
  );
}
