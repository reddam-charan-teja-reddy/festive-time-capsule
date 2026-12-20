import type { RosterMemberStub } from '@festive/shared';
import { Pencil, Users } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api/client.js';

export function RosterAndAliasesPanel({
  capsuleId,
  members,
  callerMemberId,
  aliases,
  resolveDisplayName,
  onAliasChanged,
}: {
  capsuleId: string;
  members: RosterMemberStub[];
  callerMemberId: string | null;
  aliases: Record<string, string>;
  resolveDisplayName: (memberId: string) => string;
  onAliasChanged: () => Promise<void>;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [aliasInput, setAliasInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [aliasError, setAliasError] = useState<string | null>(null);

  const saveAlias = async (targetId: string) => {
    setBusy(true);
    setAliasError(null);
    try {
      if (aliasInput.trim()) {
        await api.upsertAlias(capsuleId, targetId, aliasInput.trim());
      } else {
        await api.deleteAlias(capsuleId, targetId);
      }
      setEditingId(null);
      await onAliasChanged();
    } catch (err) {
      setAliasError((err as Error).message || 'Could not update nickname.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="paper-card rounded-3xl p-5">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-[#154e34]">
          <Users className="h-4 w-4 text-[#c42336]" />
          Who&apos;s Here ({members.length})
        </h3>
      </div>
      {aliasError && (
        <p role="alert" className="mt-2 text-xs font-medium text-[#c42336]">
          {aliasError}
        </p>
      )}

      <div className="mt-3 space-y-2">
        {members.map((m) => (
          <div
            key={m.memberId}
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#221d1a]/10 bg-[#f7f4ed] px-3.5 py-2.5"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  m.isOnline ? 'bg-[#154e34]' : 'bg-[#221d1a]/25'
                }`}
                title={m.isOnline ? 'Online' : 'Offline'}
              />
              <span className="truncate text-sm font-semibold text-[#221d1a]">
                {resolveDisplayName(m.memberId)}
                {m.role === 'HOST' && (
                  <span className="ml-1.5 rounded-full bg-[#d4a038]/25 px-2 py-0.5 text-[10px] font-bold text-[#7c5308]">
                    HOST
                  </span>
                )}
              </span>
              {aliases[m.memberId] && (
                <span className="text-xs text-[#594f47]">({m.displayName})</span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <span className="rounded-full bg-[#dce8f0] px-2.5 py-0.5 text-xs font-semibold text-[#154e34]">
                {m.dropCount} drops
              </span>
              {callerMemberId && callerMemberId !== m.memberId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(m.memberId);
                    setAliasInput(aliases[m.memberId] ?? '');
                  }}
                  aria-label={`Set nickname for ${m.displayName}`}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl hover:bg-[#dce8f0]/70"
                >
                  <Pencil className="h-4 w-4 text-[#154e34]" />
                </button>
              )}
            </div>

            {editingId === m.memberId && (
              <div className="mt-1 flex w-full flex-col gap-2 sm:flex-row">
                <input
                  value={aliasInput}
                  onChange={(e) => setAliasInput(e.target.value)}
                  placeholder="Private nickname (only you see)"
                  className="min-h-[44px] flex-1 rounded-xl border border-[#221d1a]/20 bg-white px-3 text-xs text-[#221d1a]"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void saveAlias(m.memberId)}
                  className="btn-mash btn-spruce min-h-[44px] px-4 text-xs"
                >
                  Save
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
