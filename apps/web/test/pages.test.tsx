import type { SampleCapsuleResponse } from '@festive/shared';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiClientError } from '../src/api/client.js';
import * as uploaderModule from '../src/api/uploader.js';
import { KeepsakeComposer } from '../src/components/KeepsakeComposer.js';
import * as imageProcModule from '../src/media/imageProcessor.js';
import { CapsuleRoomPage } from '../src/pages/CapsuleRoomPage.js';
import { CreateCapsulePage } from '../src/pages/CreateCapsulePage.js';
import {
  HomePage,
  RECENT_CAPSULES_STORAGE_KEY,
} from '../src/pages/HomePage.js';
import { SampleRevealPage } from '../src/pages/SampleRevealPage.js';

describe('Frontend page contracts', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('HomePage validates room codes client-side, resolves valid codes, and dismisses recent rooms', async () => {
    window.localStorage.setItem(
      RECENT_CAPSULES_STORAGE_KEY,
      JSON.stringify([
        {
          capsuleId: 'cap-old',
          slug: 'old-slug',
          title: 'Last Year Party',
          theme: 'NEW_YEAR_MIDNIGHT',
        },
      ]),
    );

    const resolveSpy = vi.spyOn(api, 'resolveCapsule').mockResolvedValue({
      capsuleId: 'cap-1',
      slug: 'winter-bash-2026',
      title: 'Winter Bash',
      theme: 'NEW_YEAR_MIDNIGHT',
      status: 'OPEN',
      requiresPasscode: false,
      hasPasscodeClearance: true,
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route
            path="/c/:slug"
            element={<div>Navigated to Room</div>}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Last Year Party')).toBeTruthy();
    fireEvent.click(
      screen.getByLabelText('Remove Last Year Party from recent rooms'),
    );
    expect(screen.queryByText('Last Year Party')).toBeNull();

    // Invalid Crockford Base32 characters (I/O/0/1) are rejected before API call
    const input = screen.getByLabelText('Room Code');
    fireEvent.change(input, { target: { value: 'IO0123' } });
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(resolveSpy).not.toHaveBeenCalled();

    // Valid Room Code normalizes whitespace/case and navigates to slug
    fireEvent.change(input, { target: { value: ' k7m9p2 ' } });
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByText('Navigated to Room')).toBeTruthy();
    expect(resolveSpy).toHaveBeenCalledWith('K7M9P2');
  });

  it('CreateCapsulePage Demo Test Mode sets isDemoMode and unlockAt > 55s lead', async () => {
    const createSpy = vi.spyOn(api, 'createCapsule').mockResolvedValue({
      capsule: {
        capsuleId: 'cap-demo',
        slug: 'demo-room-xyz',
        roomCode: 'K7M9P2',
        title: 'Demo Eve',
        theme: 'NEW_YEAR_MIDNIGHT',
        status: 'OPEN',
        sealAt: null,
        unlockAt: Date.now() + 65_000,
        occasionTimezone: 'UTC',
        hostMemberId: 'mem-host',
        settings: {
          allowedTypes: ['PHOTO_SET', 'VOICE', 'VIDEO', 'PREDICTION'],
          allowPrivateNotes: true,
          maxDropsPerMember: 15,
          requiresPasscode: false,
        },
        itemCount: 0,
        totalBytes: 0,
        stateVersion: 1,
        isSample: false,
        createdAt: Date.now(),
      },
      member: {
        memberId: 'mem-host',
        role: 'HOST',
        displayName: 'Host',
        isOnline: true,
        lastSeenAt: Date.now(),
        dropCount: 0,
        joinedAt: Date.now(),
      },
      hostSecretLink: 'http://localhost/c/demo-room-xyz?key=hostsec1234567890',
    });

    render(
      <MemoryRouter initialEntries={['/create']}>
        <Routes>
          <Route path="/create" element={<CreateCapsulePage />} />
          <Route path="/c/:slug" element={<div>Created Room</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByLabelText(/Demo Test Mode/i));
    fireEvent.change(screen.getByLabelText(/Your Display Name/i), {
      target: { value: 'Aarav' },
    });
    fireEvent.change(screen.getByLabelText(/Host PIN/i), {
      target: { value: '4321' },
    });
    fireEvent.change(screen.getByLabelText(/Secret Answer Phrase/i), {
      target: { value: 'rooftop terrace' },
    });

    const before = Date.now();
    fireEvent.click(screen.getByText('Open Festive Capsule Room'));

    expect(await screen.findByText('Created Room')).toBeTruthy();
    expect(createSpy).toHaveBeenCalledTimes(1);
    const payload = createSpy.mock.calls[0]![0];
    expect(payload.isDemoMode).toBe(true);
    expect(payload.sealAt).toBeNull();
    expect(payload.unlockAt).toBeGreaterThanOrEqual(before + 60_000);
  });

  it('CapsuleRoomPage strips ?key= synchronously before claimToken resolves and passes ULID capsuleId to PasscodeGate', async () => {
    const events: string[] = [];
    const replaceSpy = vi
      .spyOn(window.history, 'replaceState')
      .mockImplementation(() => {
        events.push('replaceState');
      });
    const claimSpy = vi.spyOn(api, 'claimToken').mockImplementation(async () => {
      events.push('claimToken');
      return {
        capsuleId: 'cap-locked-ulid',
        slug: 'locked-room',
        memberId: 'mem-1',
        role: 'HOST',
      };
    });
    vi.spyOn(api, 'resolveCapsule').mockResolvedValue({
      capsuleId: 'cap-locked-ulid',
      slug: 'locked-room',
      title: 'Locked Vault',
      theme: 'NEW_YEAR_MIDNIGHT',
      status: 'OPEN',
      requiresPasscode: true,
      hasPasscodeClearance: false,
    });
    vi.spyOn(api, 'getCapsulePublicView').mockRejectedValue(
      new ApiClientError(403, {
        code: 'PASSCODE_REQUIRED',
        message: 'Passcode required',
      }),
    );
    const verifySpy = vi
      .spyOn(api, 'verifyPasscode')
      .mockResolvedValue({ ok: true });
    vi.spyOn(api, 'getMe').mockResolvedValue({
      member: {
        memberId: 'mem-1',
        role: 'HOST',
        displayName: 'Host',
        isOnline: true,
        lastSeenAt: Date.now(),
        dropCount: 0,
        joinedAt: Date.now(),
        hasEmail: false,
        privateNoteCount: 0,
      },
      aliases: {},
      ownItems: [],
      ownPrivateNotes: [],
    });
    vi.spyOn(api, 'heartbeatPresence').mockResolvedValue(undefined);

    render(
      <MemoryRouter initialEntries={['/c/locked-room?key=secret_token_12345678']}>
        <Routes>
          <Route path="/c/:slug" element={<CapsuleRoomPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Group Capsule Entry')).toBeTruthy();
    expect(events.slice(0, 2)).toEqual(['replaceState', 'claimToken']);
    expect(replaceSpy).toHaveBeenCalledWith(null, '', '/c/locked-room');
    expect(claimSpy).toHaveBeenCalledWith('secret_token_12345678');

    fireEvent.change(screen.getByPlaceholderText('Entry passcode'), {
      target: { value: 'party2026' },
    });
    fireEvent.submit(screen.getByPlaceholderText('Entry passcode').closest('form')!);
    await waitFor(() => {
      expect(verifySpy).toHaveBeenCalledWith('cap-locked-ulid', 'party2026');
    });
  });

  it('KeepsakeComposer batches 5-photo PHOTO_SET into chunks of <= 3 active staging uploads', async () => {
    const fakeProcessed = Array.from({ length: 5 }, (_, i) => ({
      blob: new Blob([`img-${i}`], { type: 'image/jpeg' }),
      mimeType: 'image/jpeg' as const,
      filename: `p${i}.jpg`,
    }));
    vi.spyOn(imageProcModule, 'processPhotoBatch').mockResolvedValue(fakeProcessed);

    let seq = 0;
    vi.spyOn(uploaderModule, 'uploadMediaFile').mockImplementation(async () => {
      seq += 1;
      return { uploadId: `up-${seq}`, stagingKey: `staging/up-${seq}.jpg` };
    });

    const createItemSpy = vi.spyOn(api, 'createItem').mockResolvedValue({
      item: {
        itemId: 'item-batch-1',
        authorMemberId: 'mem-1',
        type: 'PHOTO_SET',
        mediaItems: [],
        totalBytes: 100,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    });
    const patchItemSpy = vi.spyOn(api, 'patchItem').mockResolvedValue({
      item: {
        itemId: 'item-batch-1',
        authorMemberId: 'mem-1',
        type: 'PHOTO_SET',
        mediaItems: [],
        totalBytes: 200,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    });
    const onSubmitted = vi.fn().mockResolvedValue(undefined);

    const { container } = render(
      <KeepsakeComposer
        capsuleId="cap-1"
        allowedTypes={['PHOTO_SET']}
        allowPrivateNotes={false}
        members={[]}
        callerMemberId="mem-1"
        resolveDisplayName={() => 'Me'}
        onSubmitted={onSubmitted}
      />,
    );

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const files = Array.from({ length: 5 }, (_, i) =>
      new File([`raw-${i}`], `photo-${i}.jpg`, { type: 'image/jpeg' }),
    );
    fireEvent.change(fileInput, { target: { files } });
    fireEvent.submit(fileInput.closest('form')!);

    await waitFor(() => {
      expect(onSubmitted).toHaveBeenCalledTimes(1);
    });
    expect(createItemSpy).toHaveBeenCalledWith(
      'cap-1',
      expect.objectContaining({
        type: 'PHOTO_SET',
        uploadIds: ['up-1', 'up-2', 'up-3'],
      }),
      expect.any(AbortSignal),
    );
    expect(patchItemSpy).toHaveBeenCalledWith(
      'cap-1',
      'item-batch-1',
      { addUploadIds: ['up-4', 'up-5'] },
      expect.any(AbortSignal),
    );
  });

  it('CapsuleRoomPage claims ?key= token and strips ?key= via history.replaceState', async () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const claimSpy = vi.spyOn(api, 'claimToken').mockResolvedValue({
      capsuleId: 'cap-2',
      slug: 'nye-room',
      memberId: 'mem-1',
      role: 'HOST',
    });
    vi.spyOn(api, 'resolveCapsule').mockResolvedValue({
      capsuleId: 'cap-2',
      slug: 'nye-room',
      title: 'NYE Vault',
      theme: 'NEW_YEAR_MIDNIGHT',
      status: 'OPEN',
      requiresPasscode: false,
      hasPasscodeClearance: true,
    });
    vi.spyOn(api, 'getCapsulePublicView').mockResolvedValue({
      capsule: {
        capsuleId: 'cap-2',
        slug: 'nye-room',
        roomCode: 'M4N8Q3',
        title: 'NYE Vault',
        theme: 'NEW_YEAR_MIDNIGHT',
        status: 'OPEN',
        sealAt: null,
        unlockAt: Date.now() + 86_400_000,
        occasionTimezone: 'UTC',
        hostMemberId: 'mem-1',
        settings: {
          allowedTypes: ['PREDICTION'],
          allowPrivateNotes: true,
          maxDropsPerMember: 15,
          requiresPasscode: false,
        },
        itemCount: 0,
        totalBytes: 0,
        stateVersion: 1,
        isSample: false,
        createdAt: Date.now(),
      },
      serverNow: Date.now(),
      members: [
        {
          memberId: 'mem-1',
          role: 'HOST',
          displayName: 'Host',
          isOnline: true,
          lastSeenAt: Date.now(),
          dropCount: 0,
          joinedAt: Date.now(),
        },
      ],
      items: [],
    });
    vi.spyOn(api, 'getMe').mockResolvedValue({
      member: {
        memberId: 'mem-1',
        role: 'HOST',
        displayName: 'Host',
        isOnline: true,
        lastSeenAt: Date.now(),
        dropCount: 0,
        joinedAt: Date.now(),
        hasEmail: false,
        privateNoteCount: 0,
      },
      aliases: {},
      ownItems: [],
      ownPrivateNotes: [],
    });
    vi.spyOn(api, 'heartbeatPresence').mockResolvedValue(undefined);

    render(
      <MemoryRouter initialEntries={['/c/nye-room?key=secret_token_12345678']}>
        <Routes>
          <Route path="/c/:slug" element={<CapsuleRoomPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('NYE Vault')).toBeTruthy();
    await waitFor(() => {
      expect(claimSpy).toHaveBeenCalledWith('secret_token_12345678');
      expect(replaceSpy).toHaveBeenCalledWith(null, '', '/c/nye-room');
    });
  });

  it('SampleRevealPage votes and unlocks demo PIN 1234 strictly in client state', async () => {
    const samplePayload: SampleCapsuleResponse = {
      capsule: {
        capsuleId: 'sample-cap',
        slug: 'sample-revealed-2026',
        roomCode: 'DEMO99',
        title: 'Winter Hearth Sample Capsule',
        theme: 'CHRISTMAS_HEARTH',
        status: 'UNLOCKED',
        sealAt: null,
        unlockAt: Date.now() - 10_000,
        occasionTimezone: 'UTC',
        hostMemberId: 'm-maya',
        settings: {
          allowedTypes: ['PREDICTION'],
          allowPrivateNotes: true,
          maxDropsPerMember: 15,
          requiresPasscode: false,
        },
        itemCount: 1,
        stateVersion: 3,
        isSample: true,
        createdAt: Date.now() - 100_000,
      },
      serverNow: Date.now(),
      members: [
        {
          memberId: 'm-maya',
          role: 'HOST',
          displayName: 'Maya',
          isOnline: false,
          lastSeenAt: Date.now(),
          dropCount: 1,
          joinedAt: Date.now() - 100_000,
        },
      ],
      items: [
        {
          itemId: 'item-pred-1',
          authorMemberId: 'm-maya',
          type: 'PREDICTION',
          text: 'Someone adopts a rescue dog by autumn!',
          mediaItems: [],
          spotOnCount: 2,
          notEvenCloseCount: 0,
          myVote: null,
          createdAt: Date.now() - 50_000,
        },
      ],
      privateNotes: [
        {
          noteId: 'note-sample-1',
          senderMemberId: 'm-maya',
          recipientMemberIds: ['m-maya'],
          keepVisibleToSender: true,
          attachmentType: 'TEXT',
          text: 'Secret sample wish: proud of everything you built this year!',
          mediaItems: [],
          createdAt: Date.now() - 50_000,
        },
      ],
      oracleLeaderboard: [
        {
          memberId: 'm-maya',
          displayName: 'Maya',
          spotOnVotes: 2,
          totalVotes: 2,
        },
      ],
      demoCredentials: {
        sampleRecipientName: 'Maya',
        samplePin: '1234',
      },
    };

    vi.spyOn(api, 'getSampleCapsule').mockResolvedValue(samplePayload);
    const voteSpy = vi.spyOn(api, 'votePrediction');

    render(
      <MemoryRouter initialEntries={['/sample']}>
        <Routes>
          <Route path="/sample" element={<SampleRevealPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText('Winter Hearth Sample Capsule'),
    ).toBeTruthy();

    // Prediction Arena client-only vote
    fireEvent.click(screen.getByText('Prediction Arena'));
    fireEvent.click(screen.getByText(/Spot On! \(2\)/));
    expect(screen.getByText(/Spot On! \(3\)/)).toBeTruthy();
    expect(voteSpy).not.toHaveBeenCalled();

    // Private Notes PIN 1234 client-only unlock
    fireEvent.click(screen.getByText('Private Notes'));
    fireEvent.click(screen.getAllByText(/Unlock Sample Note \(PIN: 1234\)/)[0]!);
    fireEvent.change(screen.getByLabelText('Demo PIN'), {
      target: { value: '1234' },
    });
    fireEvent.click(screen.getByText('Unlock Private Note'));

    expect(
      await screen.findByText(
        'Secret sample wish: proud of everything you built this year!',
      ),
    ).toBeTruthy();
  });
});
