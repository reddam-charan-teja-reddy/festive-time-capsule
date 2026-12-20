import { describe, expect, it } from 'vitest';
import {
  ApiErrorResponseSchema,
  CapsulePublicViewSchema,
  CapsuleStatus,
  CreateCapsuleRequestSchema,
  CreateItemRequestSchema,
  CreatePrivateNoteRequestSchema,
  ErrorCode,
  JoinCapsuleRequestSchema,
  MeResponseSchema,
  PresignUploadRequestSchema,
  RevealResponseSchema,
  RosterMemberStubSchema,
  SampleCapsuleResponseSchema,
  SseEventType,
  ThemePreset,
  VoteRequestSchema,
  WrappedItemStubSchema,
} from '../src/index.js';

describe('canonical enums', () => {
  it('defines all expected status, theme, error, and SSE enums', () => {
    expect(CapsuleStatus).toEqual(['OPEN', 'SEALING', 'SEALED', 'UNLOCKED']);
    expect(ThemePreset).toEqual([
      'CHRISTMAS_HEARTH',
      'NEW_YEAR_MIDNIGHT',
      'LOHRI_BONFIRE',
      'PONGAL_HARVEST',
      'CUSTOM',
    ]);
    expect(ErrorCode).toContain('SAMPLE_READ_ONLY');
    expect(ErrorCode).toContain('ACTIVE_UPLOADS_IN_PROGRESS');
    expect(ErrorCode).toContain('MAGIC_BYTE_MISMATCH');
    expect(SseEventType).toContain('AUTO_SEAL_SKIPPED_EMPTY');
    expect(SseEventType).toContain('SYNC_SNAPSHOT');
  });
});

describe('strict request DTO schemas', () => {
  it('accepts valid CreateCapsuleRequest and rejects unknown fields or invalid limits', () => {
    const valid = {
      title: 'Sharma Family 2027',
      theme: 'NEW_YEAR_MIDNIGHT',
      sealAt: 1_900_000_000_000,
      unlockAt: 1_900_086_400_000,
      isDemoMode: false,
      occasionTimezone: 'Asia/Kolkata',
      allowedTypes: ['VOICE', 'PHOTO_SET', 'PREDICTION'],
      allowPrivateNotes: true,
      maxDropsPerMember: 15,
      entryPasscode: 'winter27',
      hostDisplayName: 'Aarav',
      hostPin: '1234',
      hostAnswerQuestion: 'First pet name?',
      hostAnswerPhrase: 'Bruno',
      hostEmail: 'aarav@example.com',
    };
    expect(CreateCapsuleRequestSchema.safeParse(valid).success).toBe(true);

    // Rejects unknown fields (forbidNonWhitelisted equivalent)
    expect(
      CreateCapsuleRequestSchema.safeParse({ ...valid, isAdmin: true }).success,
    ).toBe(false);

    // Rejects out-of-range maxDropsPerMember
    expect(
      CreateCapsuleRequestSchema.safeParse({ ...valid, maxDropsPerMember: 31 }).success,
    ).toBe(false);

    // Rejects invalid hostPin
    expect(
      CreateCapsuleRequestSchema.safeParse({ ...valid, hostPin: '12' }).success,
    ).toBe(false);
  });

  it('rejects unknown fields on Join, Presign, Item, PrivateNote, and Vote DTOs', () => {
    expect(
      JoinCapsuleRequestSchema.safeParse({
        displayName: 'Priya',
        pin: '4321',
        answerQuestion: 'Street?',
        answerPhrase: 'Maple',
        role: 'HOST', // forbidden extra field
      }).success,
    ).toBe(false);

    expect(
      PresignUploadRequestSchema.safeParse({
        kind: 'ITEM',
        mediaCategory: 'PHOTO',
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
      }).success,
    ).toBe(true);

    // Oversized photo > 20 MB rejected by schema
    expect(
      PresignUploadRequestSchema.safeParse({
        kind: 'ITEM',
        mediaCategory: 'PHOTO',
        mimeType: 'image/jpeg',
        sizeBytes: 20 * 1024 * 1024 + 1,
      }).success,
    ).toBe(false);

    // Blocked MIME rejected by schema
    expect(
      PresignUploadRequestSchema.safeParse({
        kind: 'ITEM',
        mediaCategory: 'PHOTO',
        mimeType: 'image/svg+xml',
        sizeBytes: 512,
      }).success,
    ).toBe(false);

    expect(
      CreateItemRequestSchema.safeParse({
        type: 'PREDICTION',
        text: 'We move to Sydney!',
      }).success,
    ).toBe(true);

    expect(
      CreatePrivateNoteRequestSchema.safeParse({
        recipientMemberIds: ['mem-1'],
        keepVisibleToSender: true,
        attachmentType: 'TEXT',
        text: 'Happy 2028!',
      }).success,
    ).toBe(true);

    expect(
      CreatePrivateNoteRequestSchema.safeParse({
        recipientMemberIds: [],
        keepVisibleToSender: true,
        attachmentType: 'TEXT',
        text: 'Missing recipient',
      }).success,
    ).toBe(false);

    expect(VoteRequestSchema.safeParse({ verdict: 'SPOT_ON' }).success).toBe(true);
    expect(VoteRequestSchema.safeParse({ verdict: 'MAYBE' }).success).toBe(false);
  });

  it('enforces cross-field invariants on CreateCapsule, Presign, CreateItem, and CreatePrivateNote', () => {
    const baseCapsule = {
      title: 'Winter 2027',
      theme: 'NEW_YEAR_MIDNIGHT' as const,
      sealAt: 1_900_000_000_000,
      unlockAt: 1_900_086_400_000,
      occasionTimezone: 'Asia/Kolkata',
      allowedTypes: ['VOICE', 'PREDICTION'] as const,
      allowPrivateNotes: true,
      maxDropsPerMember: 15,
      hostDisplayName: 'Aarav',
      hostPin: '1234',
      hostAnswerQuestion: 'Pet?',
      hostAnswerPhrase: 'Bruno',
    };

    // Duplicate allowedTypes rejected
    expect(
      CreateCapsuleRequestSchema.safeParse({
        ...baseCapsule,
        allowedTypes: ['VOICE', 'VOICE'],
      }).success,
    ).toBe(false);

    // CUSTOM theme requires customThemeLabel
    expect(
      CreateCapsuleRequestSchema.safeParse({
        ...baseCapsule,
        theme: 'CUSTOM',
      }).success,
    ).toBe(false);
    expect(
      CreateCapsuleRequestSchema.safeParse({
        ...baseCapsule,
        theme: 'CUSTOM',
        customThemeLabel: 'Solstice',
      }).success,
    ).toBe(true);

    // PATCH_ITEM presign requires targetId
    expect(
      PresignUploadRequestSchema.safeParse({
        kind: 'PATCH_ITEM',
        mediaCategory: 'PHOTO',
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
      }).success,
    ).toBe(false);

    // PREDICTION requires non-empty text
    expect(
      CreateItemRequestSchema.safeParse({
        type: 'PREDICTION',
        text: '   ',
      }).success,
    ).toBe(false);

    // PHOTO_SET requires 1..10 uploadIds; VOICE requires exactly 1 uploadId
    expect(
      CreateItemRequestSchema.safeParse({
        type: 'PHOTO_SET',
        uploadIds: [],
      }).success,
    ).toBe(false);
    expect(
      CreateItemRequestSchema.safeParse({
        type: 'VOICE',
        uploadIds: ['u1', 'u2'],
      }).success,
    ).toBe(false);
    expect(
      CreateItemRequestSchema.safeParse({
        type: 'VOICE',
        uploadIds: ['u1'],
      }).success,
    ).toBe(true);

    // Private note TEXT requires text; PHOTO_SET requires uploadIds
    expect(
      CreatePrivateNoteRequestSchema.safeParse({
        recipientMemberIds: ['mem-1'],
        keepVisibleToSender: true,
        attachmentType: 'TEXT',
      }).success,
    ).toBe(false);
    expect(
      CreatePrivateNoteRequestSchema.safeParse({
        recipientMemberIds: ['mem-1'],
        keepVisibleToSender: true,
        attachmentType: 'PHOTO_SET',
        uploadIds: [],
      }).success,
    ).toBe(false);
  });
});

describe('strict public redaction schemas', () => {
  it('strips/rejects private secrets on RosterMemberStub and WrappedItemStub', () => {
    const memberStub = {
      memberId: 'mem-1',
      role: 'MEMBER',
      displayName: 'Priya',
      isOnline: true,
      lastSeenAt: 1_700_000_000_000,
      dropCount: 2,
      joinedAt: 1_699_999_000_000,
    };
    expect(RosterMemberStubSchema.safeParse(memberStub).success).toBe(true);
    expect(
      RosterMemberStubSchema.safeParse({ ...memberStub, pinHash: 'scrypt$...' }).success,
    ).toBe(false);
    expect(
      RosterMemberStubSchema.safeParse({ ...memberStub, email: 'p@x.com' }).success,
    ).toBe(false);
    expect(
      RosterMemberStubSchema.safeParse({ ...memberStub, privateNoteCount: 3 }).success,
    ).toBe(false);

    const wrappedStub = {
      itemId: 'item-1',
      authorMemberId: 'mem-1',
      creditedName: 'Dadi',
      type: 'PHOTO_SET',
      mediaCount: 3,
      createdAt: 1_700_000_000_000,
    };
    expect(WrappedItemStubSchema.safeParse(wrappedStub).success).toBe(true);
    expect(
      WrappedItemStubSchema.safeParse({ ...wrappedStub, text: 'secret' }).success,
    ).toBe(false);
    expect(
      WrappedItemStubSchema.safeParse({ ...wrappedStub, mediaItems: [] }).success,
    ).toBe(false);

    const publicView = {
      capsule: {
        capsuleId: 'cap-1',
        slug: 'sharma-2027-ab23cd',
        roomCode: 'AB23CD',
        title: 'Sharma 2027',
        theme: 'NEW_YEAR_MIDNIGHT',
        status: 'OPEN',
        sealAt: null,
        unlockAt: 1_900_000_000_000,
        occasionTimezone: 'Asia/Kolkata',
        hostMemberId: 'mem-host',
        settings: {
          allowedTypes: ['VOICE', 'PHOTO_SET', 'PREDICTION'],
          allowPrivateNotes: true,
          maxDropsPerMember: 15,
          requiresPasscode: false,
        },
        itemCount: 1,
        stateVersion: 2,
        isSample: false,
        createdAt: 1_699_999_000_000,
      },
      serverNow: 1_700_000_000_000,
      members: [memberStub],
      items: [wrappedStub],
    };
    expect(CapsulePublicViewSchema.safeParse(publicView).success).toBe(true);
    expect(
      CapsulePublicViewSchema.safeParse({
        ...publicView,
        capsule: { ...publicView.capsule, privateNoteCount: 5 },
      }).success,
    ).toBe(false);
  });

  it('validates ApiErrorResponse, MeResponse, RevealResponse, and SampleCapsuleResponse strict redaction', () => {
    expect(
      ApiErrorResponseSchema.safeParse({
        code: 'ACTIVE_UPLOADS_IN_PROGRESS',
        message: '1 upload still in progress',
        details: { activeUploaders: ['Priya'] },
      }).success,
    ).toBe(true);

    const mePayload = {
      member: {
        memberId: 'mem-1',
        role: 'MEMBER',
        displayName: 'Priya',
        isOnline: true,
        lastSeenAt: 1_700_000_000_000,
        dropCount: 1,
        joinedAt: 1_699_999_000_000,
        hasEmail: true,
        privateNoteCount: 0,
      },
      aliases: { 'mem-host': 'Bhai' },
      ownItems: [],
      ownPrivateNotes: [],
    };
    expect(MeResponseSchema.safeParse(mePayload).success).toBe(true);
    expect(
      MeResponseSchema.safeParse({
        ...mePayload,
        member: { ...mePayload.member, email: 'priya@example.com' },
      }).success,
    ).toBe(false);

    const revealPayload = {
      capsule: {
        capsuleId: 'cap-sample',
        slug: 'sample-festive-2026',
        roomCode: 'SAMP26',
        title: 'Sample Capsule',
        theme: 'CHRISTMAS_HEARTH',
        status: 'UNLOCKED',
        sealAt: null,
        unlockAt: 1_700_000_000_000,
        occasionTimezone: 'Australia/Sydney',
        hostMemberId: 'mem-host',
        settings: {
          allowedTypes: ['VOICE', 'PHOTO_SET', 'PREDICTION'],
          allowPrivateNotes: true,
          maxDropsPerMember: 15,
          requiresPasscode: false,
        },
        itemCount: 1,
        stateVersion: 5,
        isSample: true,
        createdAt: 1_699_000_000_000,
      },
      serverNow: 1_700_000_100_000,
      members: [
        {
          memberId: 'mem-host',
          role: 'HOST',
          displayName: 'Maya',
          isOnline: false,
          lastSeenAt: 1_699_999_000_000,
          dropCount: 1,
          joinedAt: 1_699_000_000_000,
        },
      ],
      items: [
        {
          itemId: 'item-1',
          authorMemberId: 'mem-host',
          type: 'PREDICTION',
          text: 'Snow in Melbourne!',
          mediaItems: [],
          spotOnCount: 2,
          notEvenCloseCount: 1,
          myVote: null,
          createdAt: 1_699_000_100_000,
        },
      ],
      privateNotes: [],
      oracleLeaderboard: [
        {
          memberId: 'mem-host',
          displayName: 'Maya',
          spotOnVotes: 2,
          totalVotes: 3,
        },
      ],
    };
    expect(RevealResponseSchema.safeParse(revealPayload).success).toBe(true);
    expect(
      SampleCapsuleResponseSchema.safeParse({
        ...revealPayload,
        demoCredentials: { sampleRecipientName: 'Aarav', samplePin: '1234' },
      }).success,
    ).toBe(true);
    expect(
      SampleCapsuleResponseSchema.safeParse({
        ...revealPayload,
        demoCredentials: { sampleRecipientName: 'Aarav', samplePin: 'abcd' },
      }).success,
    ).toBe(false);
  });
});
