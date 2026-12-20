import {
  type CapsulePublicMeta,
  PRESENCE_BROADCAST_INTERVAL_MS,
  type RosterMemberStub,
  type WrappedItemStub,
} from '@festive/shared';
import type { CapsuleMetaRecord, ItemRecord, MemberRecord } from '../aws/types.js';

export function toRosterMemberStub(
  member: MemberRecord,
  now = Date.now(),
): RosterMemberStub {
  return {
    memberId: member.memberId,
    role: member.role,
    displayName: member.displayName,
    isOnline: now - member.lastSeenAt < PRESENCE_BROADCAST_INTERVAL_MS,
    lastSeenAt: member.lastSeenAt,
    dropCount: member.dropCount,
    joinedAt: member.joinedAt,
  };
}

export function toWrappedItemStub(item: ItemRecord): WrappedItemStub {
  return {
    itemId: item.itemId,
    authorMemberId: item.authorMemberId,
    ...(item.creditedName ? { creditedName: item.creditedName } : {}),
    type: item.type,
    mediaCount: item.mediaItems.length,
    createdAt: item.createdAt,
  };
}

export function toCapsulePublicMeta(meta: CapsuleMetaRecord): CapsulePublicMeta {
  return {
    capsuleId: meta.capsuleId,
    slug: meta.slug,
    roomCode: meta.roomCode,
    title: meta.title,
    theme: meta.theme,
    ...(meta.customThemeLabel ? { customThemeLabel: meta.customThemeLabel } : {}),
    status: meta.status,
    sealAt: meta.sealAt ?? null,
    unlockAt: meta.unlockAt,
    ...(meta.sealingStartedAt !== undefined
      ? { sealingStartedAt: meta.sealingStartedAt }
      : {}),
    ...(meta.sealFinalizeAt !== undefined
      ? { sealFinalizeAt: meta.sealFinalizeAt }
      : {}),
    ...(meta.sealedAt !== undefined ? { sealedAt: meta.sealedAt } : {}),
    ...(meta.unlockedAt !== undefined ? { unlockedAt: meta.unlockedAt } : {}),
    occasionTimezone: meta.occasionTimezone,
    hostMemberId: meta.hostMemberId,
    settings: {
      allowedTypes: meta.settings.allowedTypes,
      allowPrivateNotes: meta.settings.allowPrivateNotes,
      maxDropsPerMember: meta.settings.maxDropsPerMember,
      requiresPasscode: Boolean(meta.settings.entryPasscodeHash),
    },
    itemCount: meta.itemCount,
    totalBytes: meta.totalBytes,
    stateVersion: meta.stateVersion,
    isSample: Boolean(meta.isSample),
    createdAt: meta.createdAt,
  };
}
