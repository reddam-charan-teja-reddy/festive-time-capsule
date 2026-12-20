import {
  type CapsulePublicMeta,
  type MeResponse,
  PRESENCE_BROADCAST_INTERVAL_MS,
  resolveDisplayName as sharedResolveDisplayName,
  type RevealResponse,
  type RosterMemberStub,
  type WrappedItemStub,
} from '@festive/shared';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api, ApiClientError } from '../api/client.js';
import {
  type SseConnectionStatus,
  subscribeCapsuleEvents,
} from '../api/sse.js';
import type { VoteVerdict } from '@festive/shared';

export interface CapsuleContextValue {
  capsule: CapsulePublicMeta | null;
  serverOffsetMs: number;
  members: RosterMemberStub[];
  aliases: Record<string, string>;
  me: MeResponse | null;
  items: WrappedItemStub[];
  revealData: RevealResponse | null;
  sseStatus: SseConnectionStatus;
  passcodeRequired: boolean;
  loading: boolean;
  error: string | null;
  personalSaveLink: string | null;
  setPersonalSaveLink: (link: string | null) => void;
  refreshAll: () => Promise<void>;
  refreshMe: () => Promise<void>;
  refreshReveal: () => Promise<void>;
  votePrediction: (itemId: string, verdict: VoteVerdict) => Promise<void>;
  resolveDisplayName: (memberId: string) => string;
}

const CapsuleContext = createContext<CapsuleContextValue | null>(null);

export function CapsuleProvider({
  capsuleId,
  children,
}: {
  capsuleId: string;
  children: ReactNode;
}) {
  const [capsule, setCapsule] = useState<CapsulePublicMeta | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [members, setMembers] = useState<RosterMemberStub[]>([]);
  const [items, setItems] = useState<WrappedItemStub[]>([]);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [revealData, setRevealData] = useState<RevealResponse | null>(null);
  const [sseStatus, setSseStatus] = useState<SseConnectionStatus>('CONNECTING');
  const [passcodeRequired, setPasscodeRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [personalSaveLink, setPersonalSaveLink] = useState<string | null>(null);
  const [, setPresenceTick] = useState(0);
  const serverOffsetRef = useRef(0);
  const itemIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    serverOffsetRef.current = serverOffsetMs;
  }, [serverOffsetMs]);

  useEffect(() => {
    itemIdsRef.current = new Set(items.map((i) => i.itemId));
  }, [items]);

  const refreshMe = useCallback(async () => {
    try {
      const myData = await api.getMe(capsuleId);
      setMe(myData);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        setMe(null);
        return;
      }
      throw err;
    }
  }, [capsuleId]);

  const refreshReveal = useCallback(async () => {
    try {
      const rev = await api.getReveal(capsuleId);
      setRevealData(rev);
      setCapsule(rev.capsule);
      setMembers(rev.members);
      setServerOffsetMs(rev.serverNow - Date.now());
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 403) {
        return;
      }
      throw err;
    }
  }, [capsuleId]);

  const refreshAll = useCallback(async () => {
    try {
      const view = await api.getCapsulePublicView(capsuleId);
      setPasscodeRequired(false);
      setError(null);
      setCapsule(view.capsule);
      setServerOffsetMs(view.serverNow - Date.now());
      setMembers(view.members);
      setItems(view.items);
      await refreshMe();
      if (view.capsule.status === 'UNLOCKED') {
        await refreshReveal();
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'PASSCODE_REQUIRED') {
        setPasscodeRequired(true);
        setError(null);
      } else {
        setError((err as Error).message);
      }
    } finally {
      setLoading(false);
    }
  }, [capsuleId, refreshMe, refreshReveal]);

  useEffect(() => {
    setLoading(true);
    refreshAll().catch(() => undefined);
  }, [refreshAll]);

  // SSE live updates (only after initial load & passcode clearance)
  useEffect(() => {
    if (loading || passcodeRequired || !capsuleId) return;
    return subscribeCapsuleEvents(capsuleId, {
      onStatusChange: setSseStatus,
      onResync: refreshAll,
      onEvent: (eventType, data) => {
        if (eventType === 'SYNC_SNAPSHOT') {
          const snap = data as {
            capsule: CapsulePublicMeta;
            serverNow: number;
            members: RosterMemberStub[];
            items: WrappedItemStub[];
          };
          setCapsule(snap.capsule);
          setServerOffsetMs(snap.serverNow - Date.now());
          setMembers(snap.members);
          setItems(snap.items);
          if (snap.capsule.status === 'UNLOCKED') {
            refreshReveal().catch(() => undefined);
          }
          return;
        }
        if (eventType === 'MEMBER_JOINED') {
          const { member } = data as { member: RosterMemberStub };
          setMembers((prev) =>
            prev.some((m) => m.memberId === member.memberId)
              ? prev
              : [...prev, member],
          );
          return;
        }
        if (eventType === 'PRESENCE_UPDATED') {
          const { memberId, lastSeenAt } = data as {
            memberId: string;
            lastSeenAt: number;
          };
          setMembers((prev) =>
            prev.map((m) =>
              m.memberId === memberId ? { ...m, isOnline: true, lastSeenAt } : m,
            ),
          );
          return;
        }
        if (eventType === 'ITEM_ADDED') {
          const { item } = data as { item: WrappedItemStub };
          if (itemIdsRef.current.has(item.itemId)) {
            return;
          }
          itemIdsRef.current.add(item.itemId);
          setItems((prev) =>
            prev.some((i) => i.itemId === item.itemId) ? prev : [...prev, item],
          );
          setMembers((prev) =>
            prev.map((m) =>
              m.memberId === item.authorMemberId
                ? { ...m, dropCount: m.dropCount + 1 }
                : m,
            ),
          );
          return;
        }
        if (eventType === 'ITEM_UPDATED') {
          const { item } = data as { item: WrappedItemStub };
          setItems((prev) =>
            prev.map((i) => (i.itemId === item.itemId ? item : i)),
          );
          return;
        }
        if (eventType === 'ITEM_DELETED') {
          const { itemId } = data as { itemId: string };
          setItems((prev) => prev.filter((i) => i.itemId !== itemId));
          refreshAll().catch(() => undefined);
          return;
        }
        if (
          eventType === 'SEAL_EXTENDED' ||
          eventType === 'AUTO_SEAL_SKIPPED_EMPTY' ||
          eventType === 'SEALING' ||
          eventType === 'CAPSULE_SEALED' ||
          eventType === 'CAPSULE_UNLOCKED' ||
          eventType === 'VOTE_UPDATED'
        ) {
          refreshAll().catch(() => undefined);
        }
      },
    });
  }, [capsuleId, loading, passcodeRequired, refreshAll, refreshReveal]);

  // 15s lightweight presence-expiry timer (independent of serverOffsetMs updates)
  useEffect(() => {
    const expiryTimer = window.setInterval(() => {
      const now = Date.now() + serverOffsetRef.current;
      setMembers((prev) =>
        prev.map((m) => ({
          ...m,
          isOnline: now - m.lastSeenAt < PRESENCE_BROADCAST_INTERVAL_MS,
        })),
      );
      setPresenceTick((t) => t + 1);
    }, 15_000);
    return () => clearInterval(expiryTimer);
  }, [capsuleId]);

  // 30s presence heartbeat when authenticated
  const authMemberId = me?.member.memberId;
  useEffect(() => {
    if (!authMemberId) return;
    const heartbeatTimer = window.setInterval(() => {
      api.heartbeatPresence(capsuleId).catch(() => undefined);
    }, 30_000);
    return () => clearInterval(heartbeatTimer);
  }, [capsuleId, authMemberId]);

  // Refresh presigned S3 media URLs every 12 minutes so long-lived Reveal / TV sessions do not expire
  const capsuleStatus = capsule?.status;
  useEffect(() => {
    if (!capsuleId || (capsuleStatus !== 'UNLOCKED' && capsuleStatus !== 'OPEN')) {
      return;
    }
    const refreshTimer = window.setInterval(() => {
      if (capsuleStatus === 'UNLOCKED') {
        refreshReveal().catch(() => undefined);
      } else if (authMemberId) {
        refreshMe().catch(() => undefined);
      }
    }, 12 * 60 * 1000);
    return () => clearInterval(refreshTimer);
  }, [capsuleId, capsuleStatus, authMemberId, refreshReveal, refreshMe]);

  const votePrediction = useCallback(
    async (itemId: string, verdict: VoteVerdict) => {
      const prevReveal = revealData;
      if (prevReveal) {
        setRevealData({
          ...prevReveal,
          items: prevReveal.items.map((item) => {
            if (item.itemId !== itemId) return item;
            let spotOnCount = item.spotOnCount;
            let notEvenCloseCount = item.notEvenCloseCount;
            if (item.myVote === 'SPOT_ON') spotOnCount = Math.max(0, spotOnCount - 1);
            if (item.myVote === 'NOT_EVEN_CLOSE') {
              notEvenCloseCount = Math.max(0, notEvenCloseCount - 1);
            }
            if (verdict === 'SPOT_ON') spotOnCount += 1;
            if (verdict === 'NOT_EVEN_CLOSE') notEvenCloseCount += 1;
            return { ...item, myVote: verdict, spotOnCount, notEvenCloseCount };
          }),
        });
      }
      try {
        const res = await api.votePrediction(capsuleId, itemId, { verdict });
        setRevealData((curr) => {
          if (!curr) return curr;
          const nextItems = curr.items.map((item) =>
            item.itemId === itemId
              ? {
                  ...item,
                  spotOnCount: res.spotOnCount,
                  notEvenCloseCount: res.notEvenCloseCount,
                  myVote: res.myVote,
                }
              : item,
          );
          const tally = new Map<string, { spotOnVotes: number; totalVotes: number }>();
          for (const item of nextItems) {
            if (item.type !== 'PREDICTION') continue;
            const entry = tally.get(item.authorMemberId) ?? { spotOnVotes: 0, totalVotes: 0 };
            entry.spotOnVotes += item.spotOnCount;
            entry.totalVotes += item.spotOnCount + item.notEvenCloseCount;
            tally.set(item.authorMemberId, entry);
          }
          const memberNames = new Map(curr.members.map((m) => [m.memberId, m.displayName]));
          const nextLeaderboard = Array.from(tally.entries())
            .map(([memberId, counts]) => ({
              memberId,
              displayName: memberNames.get(memberId) ?? 'Guest',
              spotOnVotes: counts.spotOnVotes,
              totalVotes: counts.totalVotes,
            }))
            .sort((a, b) =>
              b.spotOnVotes !== a.spotOnVotes
                ? b.spotOnVotes - a.spotOnVotes
                : b.totalVotes - a.totalVotes,
            );
          return {
            ...curr,
            items: nextItems,
            oracleLeaderboard: nextLeaderboard,
          };
        });
      } catch (err) {
        if (prevReveal) {
          setRevealData(prevReveal);
        }
        throw err;
      }
    },
    [capsuleId, revealData],
  );

  const aliases = useMemo(() => me?.aliases ?? {}, [me]);

  const resolveDisplayName = useCallback(
    (memberId: string) => sharedResolveDisplayName(memberId, aliases, members),
    [aliases, members],
  );

  const value: CapsuleContextValue = {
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
  };

  return (
    <CapsuleContext.Provider value={value}>{children}</CapsuleContext.Provider>
  );
}

export function useCapsule(): CapsuleContextValue {
  const ctx = useContext(CapsuleContext);
  if (!ctx) {
    throw new Error('useCapsule must be used inside CapsuleProvider');
  }
  return ctx;
}
