import type {
  AbortUploadResponse,
  ApiErrorResponse,
  CapsulePublicView,
  ClaimTokenResponse,
  CompleteUploadRequest,
  CompleteUploadResponse,
  CreateCapsuleRequest,
  CreateCapsuleResponse,
  CreateItemRequest,
  CreatePrivateNoteRequest,
  CreatePrivateNoteResponse,
  DeleteAliasResponse,
  DeleteResponse,
  ErrorCode,
  ExtendSealResponse,
  HealthResponse,
  HostAuthResponse,
  HostResetPinRequest,
  HostResetPinResponse,
  JoinCapsuleRequest,
  JoinCapsuleResponse,
  MemberResetPinRequest,
  MemberResetPinResponse,
  MeResponse,
  PartUrlsResponse,
  PatchItemRequest,
  PatchPrivateNoteRequest,
  PresignUploadRequest,
  PresignUploadResponse,
  ReclaimMemberResponse,
  RecoveryQuestionResponse,
  ResolveCapsuleResponse,
  RevealResponse,
  RotateTokenResponse,
  SampleCapsuleResponse,
  SealCapsuleResponse,
  UpdateEmailResponse,
  UpsertAliasResponse,
  VoteRequest,
  VoteResponse,
} from '@festive/shared';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: ErrorCode;
  public readonly details?: ApiErrorResponse['details'];

  constructor(status: number, body: ApiErrorResponse) {
    super(body.message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = body.code;
    this.details = body.details;
  }
}

export interface ApiFetchOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
}

export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Capsule-Client': '1',
  };
  let serializedBody: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    serializedBody = JSON.stringify(options.body);
  }

  const res = await fetch(path, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers,
    body: serializedBody,
    signal: options.signal,
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      if (!res.ok) {
        throw new ApiClientError(res.status, {
          code: 'VALIDATION_ERROR',
          message: `Request failed (${res.status})`,
        });
      }
      throw new Error('Invalid JSON response from server');
    }
  }

  if (!res.ok) {
    const errBody = data as Partial<ApiErrorResponse>;
    throw new ApiClientError(res.status, {
      code: errBody.code ?? 'VALIDATION_ERROR',
      message: errBody.message ?? `Request failed (${res.status})`,
      details: errBody.details,
    });
  }

  return data as T;
}

export const api = {
  health: () => apiFetch<HealthResponse>('/api/health'),
  getSampleCapsule: () => apiFetch<SampleCapsuleResponse>('/api/demo/sample-capsule'),

  createCapsule: (body: CreateCapsuleRequest) =>
    apiFetch<CreateCapsuleResponse>('/api/capsules', { method: 'POST', body }),

  resolveCapsule: (codeOrSlug: string) =>
    apiFetch<ResolveCapsuleResponse>(
      `/api/capsules/resolve/${encodeURIComponent(codeOrSlug)}`,
    ),

  verifyPasscode: (capsuleId: string, entryPasscode: string) =>
    apiFetch<{ ok: true }>(`/api/capsules/${capsuleId}/verify-passcode`, {
      method: 'POST',
      body: { entryPasscode },
    }),

  getCapsulePublicView: (capsuleId: string) =>
    apiFetch<CapsulePublicView>(`/api/capsules/${capsuleId}`),

  hostAuth: (capsuleId: string, pin: string) =>
    apiFetch<HostAuthResponse>(`/api/capsules/${capsuleId}/host/auth`, {
      method: 'POST',
      body: { pin },
    }),

  getHostRecoveryQuestion: (capsuleId: string) =>
    apiFetch<RecoveryQuestionResponse>(
      `/api/capsules/${capsuleId}/host/recovery-question`,
    ),

  hostResetPin: (capsuleId: string, body: HostResetPinRequest) =>
    apiFetch<HostResetPinResponse>(`/api/capsules/${capsuleId}/host/reset-pin`, {
      method: 'POST',
      body,
    }),

  extendSeal: (capsuleId: string, sealAt: number | null) =>
    apiFetch<ExtendSealResponse>(`/api/capsules/${capsuleId}/host/extend-seal`, {
      method: 'PATCH',
      body: { sealAt },
    }),

  sealCapsule: (capsuleId: string, confirmGrace?: boolean) =>
    apiFetch<SealCapsuleResponse>(`/api/capsules/${capsuleId}/host/seal`, {
      method: 'POST',
      body: confirmGrace ? { confirmGrace } : {},
    }),

  claimToken: (token: string) =>
    apiFetch<ClaimTokenResponse>('/api/auth/claim-token', {
      method: 'POST',
      body: { token },
    }),

  joinCapsule: (capsuleId: string, body: JoinCapsuleRequest) =>
    apiFetch<JoinCapsuleResponse>(`/api/capsules/${capsuleId}/join`, {
      method: 'POST',
      body,
    }),

  reclaimMember: (capsuleId: string, memberId: string, pin: string) =>
    apiFetch<ReclaimMemberResponse>(`/api/capsules/${capsuleId}/reclaim`, {
      method: 'POST',
      body: { memberId, pin },
    }),

  getMemberRecoveryQuestion: (capsuleId: string, memberId: string) =>
    apiFetch<RecoveryQuestionResponse>(
      `/api/capsules/${capsuleId}/members/${memberId}/recovery-question`,
    ),

  memberResetPin: (capsuleId: string, body: MemberResetPinRequest) =>
    apiFetch<MemberResetPinResponse>(`/api/capsules/${capsuleId}/reset-pin`, {
      method: 'POST',
      body,
    }),

  rotateToken: (capsuleId: string) =>
    apiFetch<RotateTokenResponse>(`/api/capsules/${capsuleId}/rotate-token`, {
      method: 'POST',
    }),

  logout: (capsuleId: string) =>
    apiFetch<{ ok: true }>(`/api/capsules/${capsuleId}/logout`, { method: 'POST' }),

  getMe: (capsuleId: string) =>
    apiFetch<MeResponse>(`/api/capsules/${capsuleId}/me`),

  updateEmail: (capsuleId: string, email: string | null) =>
    apiFetch<UpdateEmailResponse>(`/api/capsules/${capsuleId}/me/email`, {
      method: 'PATCH',
      body: { email },
    }),

  heartbeatPresence: (capsuleId: string) =>
    apiFetch<void>(`/api/capsules/${capsuleId}/presence`, { method: 'POST' }),

  upsertAlias: (capsuleId: string, targetMemberId: string, aliasName: string) =>
    apiFetch<UpsertAliasResponse>(
      `/api/capsules/${capsuleId}/aliases/${targetMemberId}`,
      { method: 'PUT', body: { aliasName } },
    ),

  deleteAlias: (capsuleId: string, targetMemberId: string) =>
    apiFetch<DeleteAliasResponse>(
      `/api/capsules/${capsuleId}/aliases/${targetMemberId}`,
      { method: 'DELETE' },
    ),

  presignUpload: (capsuleId: string, body: PresignUploadRequest, signal?: AbortSignal) =>
    apiFetch<PresignUploadResponse>(`/api/capsules/${capsuleId}/uploads/presign`, {
      method: 'POST',
      body,
      signal,
    }),

  getPartUrls: (
    capsuleId: string,
    uploadId: string,
    partNumbers: number[],
    signal?: AbortSignal,
  ) =>
    apiFetch<PartUrlsResponse>(
      `/api/capsules/${capsuleId}/uploads/${uploadId}/part-urls`,
      { method: 'POST', body: { partNumbers }, signal },
    ),

  completeMultipart: (
    capsuleId: string,
    uploadId: string,
    body: CompleteUploadRequest,
    signal?: AbortSignal,
  ) =>
    apiFetch<CompleteUploadResponse>(
      `/api/capsules/${capsuleId}/uploads/${uploadId}/complete`,
      { method: 'POST', body, signal },
    ),

  abortUpload: (capsuleId: string, uploadId: string) =>
    apiFetch<AbortUploadResponse>(
      `/api/capsules/${capsuleId}/uploads/${uploadId}/abort`,
      { method: 'POST' },
    ),

  createItem: (capsuleId: string, body: CreateItemRequest, signal?: AbortSignal) =>
    apiFetch<{ item: MeResponse['ownItems'][number] }>(
      `/api/capsules/${capsuleId}/items`,
      { method: 'POST', body, signal },
    ),

  patchItem: (
    capsuleId: string,
    itemId: string,
    body: PatchItemRequest,
    signal?: AbortSignal,
  ) =>
    apiFetch<{ item: MeResponse['ownItems'][number] }>(
      `/api/capsules/${capsuleId}/items/${itemId}`,
      { method: 'PATCH', body, signal },
    ),

  deleteItem: (capsuleId: string, itemId: string) =>
    apiFetch<DeleteResponse>(`/api/capsules/${capsuleId}/items/${itemId}`, {
      method: 'DELETE',
    }),

  createPrivateNote: (
    capsuleId: string,
    body: CreatePrivateNoteRequest,
    signal?: AbortSignal,
  ) =>
    apiFetch<CreatePrivateNoteResponse>(
      `/api/capsules/${capsuleId}/private-notes`,
      { method: 'POST', body, signal },
    ),

  patchPrivateNote: (
    capsuleId: string,
    noteId: string,
    body: PatchPrivateNoteRequest,
    signal?: AbortSignal,
  ) =>
    apiFetch<{ note: MeResponse['ownPrivateNotes'][number] }>(
      `/api/capsules/${capsuleId}/private-notes/${noteId}`,
      { method: 'PATCH', body, signal },
    ),

  deletePrivateNote: (capsuleId: string, noteId: string) =>
    apiFetch<DeleteResponse>(
      `/api/capsules/${capsuleId}/private-notes/${noteId}`,
      { method: 'DELETE' },
    ),

  getReveal: (capsuleId: string) =>
    apiFetch<RevealResponse>(`/api/capsules/${capsuleId}/reveal`),

  votePrediction: (capsuleId: string, itemId: string, body: VoteRequest) =>
    apiFetch<VoteResponse>(`/api/capsules/${capsuleId}/items/${itemId}/vote`, {
      method: 'POST',
      body,
    }),
};
