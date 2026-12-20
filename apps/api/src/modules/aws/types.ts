import type {
  CapsuleStatus,
  ContributionType,
  MediaCategory,
  MemberRole,
  PrivateNoteAttachmentType,
  ThemePreset,
  UploadKind,
  UploadMode,
  VoteVerdict,
} from '@festive/shared';

export interface CapsuleMetaRecord {
  PK: string;
  SK: 'META';
  capsuleId: string;
  slug: string;
  roomCode: string;
  title: string;
  theme: ThemePreset;
  customThemeLabel?: string;
  status: CapsuleStatus;
  sealAt?: number;
  unlockAt: number;
  sealingStartedAt?: number;
  sealFinalizeAt?: number;
  sealedAt?: number;
  unlockedAt?: number;
  unlockEmailsSent: boolean;
  occasionTimezone: string;
  hostMemberId: string;
  settings: {
    allowedTypes: ContributionType[];
    allowPrivateNotes: boolean;
    maxDropsPerMember: number;
    maxPrivateNotes: number;
    entryPasscodeHash?: string;
  };
  totalBytes: number;
  itemCount: number;
  privateNoteCount: number;
  stateVersion: number;
  sealScheduleName?: string;
  finalizeScheduleName?: string;
  unlockScheduleName?: string;
  isSample?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface MemberRecord {
  PK: string;
  SK: string; // MEM#<memberId>
  memberId: string;
  role: MemberRole;
  displayName: string;
  pinHash: string;
  answerQuestion: string;
  answerHash: string;
  tokenHash: string;
  encryptedSaveToken?: string;
  email?: string;
  joinedAt: number;
  lastSeenAt: number;
  dropCount: number;
  privateNoteCount: number;
  failedPinAttempts: number;
  pinLockedUntil: number;
  failedAnswerAttempts: number;
  answerLockedUntil: number;
}

export interface TokenLookupRecord {
  PK: string; // TOK#<sha256>
  SK: 'LOOKUP';
  capsuleId: string;
  memberId: string;
  role: MemberRole;
  createdAt: number;
}

export interface StagingRecord {
  PK: string;
  SK: string; // STG#<uploadId>
  uploadId: string;
  memberId: string;
  kind: UploadKind;
  mode: UploadMode;
  targetId?: string;
  mediaCategory: MediaCategory;
  mimeType: string;
  stagingKey: string;
  declaredBytes: number;
  s3UploadId?: string;
  status: 'ACTIVE' | 'COMMITTED' | 'ABORTED';
  createdAt: number;
  expiresAt: number;
  ttl: number;
}

export interface StoredMediaObject {
  key: string;
  mimeType: string;
  sizeBytes: number;
  order: number;
}

export interface ItemRecord {
  PK: string;
  SK: string; // ITEM#<ulid>
  itemId: string;
  authorMemberId: string;
  creditedName?: string;
  type: ContributionType;
  text?: string;
  targetName?: string;
  mediaItems: StoredMediaObject[];
  totalBytes: number;
  spotOnCount: number;
  notEvenCloseCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface PrivateNoteRecord {
  PK: string;
  SK: string; // NOTE#<ulid>
  noteId: string;
  senderMemberId: string;
  recipientMemberIds: string[];
  keepVisibleToSender: boolean;
  attachmentType: PrivateNoteAttachmentType;
  text?: string;
  mediaItems: StoredMediaObject[];
  totalBytes: number;
  createdAt: number;
  updatedAt: number;
}

export interface VoteRecord {
  PK: string;
  SK: string; // VOTE#<itemId>#<voterId>
  itemId: string;
  voterMemberId: string;
  verdict: VoteVerdict;
  createdAt: number;
  updatedAt: number;
}

export interface AliasRecord {
  PK: string;
  SK: string; // ALIAS#<viewerId>#<targetId>
  viewerId: string;
  targetId: string;
  aliasName: string;
  updatedAt: number;
}
