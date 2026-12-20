import { Calendar, Check, Copy, KeyRound, Mail, Share2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { downloadCapsuleIcs } from '../media/ics.js';
import { ModalDialog } from './ModalDialog.js';

export function SaveSpotModal({
  open,
  onClose,
  capsuleId,
  slug,
  title,
  unlockAt,
  personalSaveLink,
  hasEmail = false,
  onSaveLinkUpdated,
  onEmailUpdated,
}: {
  open: boolean;
  onClose: () => void;
  capsuleId: string;
  slug: string;
  title: string;
  unlockAt: number;
  personalSaveLink: string | null;
  hasEmail?: boolean;
  onSaveLinkUpdated: (newLink: string) => void;
  onEmailUpdated?: () => Promise<void>;
}) {
  const [copied, setCopied] = useState(false);
  const [email, setEmail] = useState('');
  const [emailStatus, setEmailStatus] = useState<{ text: string; isError: boolean } | null>(null);
  const [savingEmail, setSavingEmail] = useState(false);
  const [rotatingLink, setRotatingLink] = useState(false);

  useEffect(() => {
    if (!open) {
      setCopied(false);
      setEmailStatus(null);
    }
  }, [open]);

  const capsuleUrl = `${window.location.origin}/c/${slug}`;

  const copyLink = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setEmailStatus({
        text: 'Clipboard blocked — long-press or copy the URL directly.',
        isError: true,
      });
    }
  };

  const whatsappUrl = personalSaveLink
    ? `https://wa.me/?text=${encodeURIComponent(
        `My Festive Time Capsule spot for "${title}" (keep private!): ${personalSaveLink}`,
      )}`
    : null;

  const handleGenerateNewSaveLink = async () => {
    setRotatingLink(true);
    setEmailStatus(null);
    try {
      const res = await api.rotateToken(capsuleId);
      onSaveLinkUpdated(res.personalSaveLink);
      setEmailStatus({
        text: 'Generated a new Personal Save Link (previous saved links are now inactive).',
        isError: false,
      });
    } catch (err) {
      setEmailStatus({ text: (err as Error).message, isError: true });
    } finally {
      setRotatingLink(false);
    }
  };

  const handleSaveEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setSavingEmail(true);
    setEmailStatus(null);
    try {
      const res = await api.updateEmail(capsuleId, email.trim());
      if (res.personalSaveLink) {
        onSaveLinkUpdated(res.personalSaveLink);
      }
      await onEmailUpdated?.();
      setEmail('');
      setEmailStatus({ text: 'Reminder email saved!', isError: false });
    } catch (err) {
      setEmailStatus({ text: (err as Error).message, isError: true });
    } finally {
      setSavingEmail(false);
    }
  };

  const handleClearEmail = async () => {
    setSavingEmail(true);
    setEmailStatus(null);
    try {
      await api.updateEmail(capsuleId, null);
      await onEmailUpdated?.();
      setEmailStatus({ text: 'Reminder email removed.', isError: false });
    } catch (err) {
      setEmailStatus({ text: (err as Error).message, isError: true });
    } finally {
      setSavingEmail(false);
    }
  };

  return (
    <ModalDialog open={open} onClose={onClose} ariaLabel="Save your spot">
      <div className="ticking-bar" aria-hidden="true" />
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="bodoni text-2xl font-bold text-[#154e34]">
            Save Your Spot for Next Year!
          </h2>
          <p className="mt-1 text-sm text-[#594f47]">
            Keep your Personal Save Link handy so you can open your Private
            Notes even if you switch phones.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close save spot dialog"
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full hover:bg-[#dce8f0]/60"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {personalSaveLink ? (
          <button
            type="button"
            onClick={() => copyLink(personalSaveLink)}
            className="btn-mash btn-cran px-4 text-xs"
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? 'Copied!' : 'Copy Personal Save Link'}
          </button>
        ) : (
          <button
            type="button"
            disabled={rotatingLink}
            onClick={handleGenerateNewSaveLink}
            className="btn-mash btn-cran px-4 text-xs"
          >
            <KeyRound className="h-4 w-4" />
            {rotatingLink ? 'Generating...' : 'Generate New Save Link'}
          </button>
        )}

        <button
          type="button"
          onClick={() =>
            downloadCapsuleIcs({
              capsuleId,
              title,
              unlockAt,
              capsuleUrl,
              ...(personalSaveLink ? { personalSaveLink } : {}),
            })
          }
          className="btn-mash btn-ice px-4 text-xs"
        >
          <Calendar className="h-4 w-4" />
          Download Calendar (.ics)
        </button>
      </div>

      {!personalSaveLink && (
        <p className="mt-2.5 text-xs text-[#594f47]">
          Secret links are only shown once when you join or rotate. Generate a
          new link above (replaces prior links), or{' '}
          <button
            type="button"
            onClick={() => copyLink(capsuleUrl)}
            className="font-semibold text-[#154e34] underline"
          >
            copy the public room URL
          </button>{' '}
          and reclaim anytime with your PIN.
        </p>
      )}

      {whatsappUrl && (
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noreferrer"
          className="btn-mash btn-spruce mt-3 w-full text-xs"
        >
          <Share2 className="h-4 w-4" />
          WhatsApp Self-Share (Save Link)
        </a>
      )}

      <form
        onSubmit={handleSaveEmail}
        className="mt-5 border-t border-[#221d1a]/12 pt-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="block text-xs font-semibold text-[#594f47]">
            Optional: Email me my Save Link on Reveal Day
            {hasEmail ? ' (Configured)' : ''}
          </label>
          {hasEmail && (
            <button
              type="button"
              disabled={savingEmail}
              onClick={handleClearEmail}
              className="text-xs font-semibold text-[#c42336] underline"
            >
              Remove saved email
            </button>
          )}
        </div>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={hasEmail ? 'Update saved email...' : 'you@example.com'}
            className="min-h-[44px] flex-1 rounded-xl border border-[#221d1a]/20 bg-white px-3.5 text-sm text-[#221d1a] placeholder:text-[#594f47]/60"
          />
          <button
            type="submit"
            disabled={savingEmail}
            className="btn-mash btn-paper min-h-[44px] px-4 text-xs"
          >
            <Mail className="h-4 w-4 text-[#c42336]" />
            Save
          </button>
        </div>
        {emailStatus && (
          <p
            role={emailStatus.isError ? 'alert' : 'status'}
            className={`mt-2 text-xs font-semibold ${
              emailStatus.isError ? 'text-[#c42336]' : 'text-[#154e34]'
            }`}
          >
            {emailStatus.text}
          </p>
        )}
      </form>
    </ModalDialog>
  );
}
