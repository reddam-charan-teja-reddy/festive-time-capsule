import { expect, test } from '@playwright/test';
import { buildSamplePngBuffer, buildSampleWavBuffer } from '../../../scripts/seed-sample.js';

function toLocalDateTimeInput(epochMs: number): string {
  const d = new Date(epochMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

test.describe('Festive Time Capsule — Multi-Context E2E Suite', () => {
  test('Sample capsule loads, plays media, votes locally, and unlocks demo PIN 1234', async ({
    page,
  }) => {
    await page.goto('/');
    const start = Date.now();
    await page.getByRole('link', { name: /Explore Sample Revealed Capsule/i }).click();
    await page.waitForURL('**/sample');
    await expect(page.getByText('Winter Hearth 2025 → 2026 Reunion')).toBeVisible();
    expect(Date.now() - start).toBeLessThan(3000);

    // Memory Board shows rendered photo & audio with valid src
    await page.getByRole('button', { name: 'Memory Board' }).click();
    const img = page.locator('img').first();
    await expect(img).toBeVisible();
    await expect(async () => {
      const loaded = await img.evaluate(
        (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0,
      );
      expect(loaded).toBe(true);
    }).toPass();

    const audio = page.locator('audio').first();
    await expect(audio).toBeVisible();
    await expect(async () => {
      const ready = await audio.evaluate((el) => {
        const a = el as HTMLAudioElement;
        return Boolean(a.currentSrc) && a.error === null;
      });
      expect(ready).toBe(true);
    }).toPass();

    // Sample room also resolves via 6-char Room Code SMPL26 (SK: LOCK)
    await page.goto('/');
    await page.getByLabel('Room Code').fill('smpl26');
    await page.getByRole('button', { name: 'Enter Room' }).click();
    await page.waitForURL('**/c/sample-winter-hearth-2026');
    await page.goto('/sample');

    // Prediction Arena client-side voting (toggles away from pre-seeded SPOT_ON and back)
    await page.getByRole('button', { name: 'Prediction Arena' }).click();
    const spotOnBtn = page.getByRole('button', { name: /Spot On!/i }).first();
    const notEvenCloseBtn = page.getByRole('button', { name: /Not Even Close!/i }).first();
    await expect(spotOnBtn).toHaveText(/Spot On! \(2\)/);
    await notEvenCloseBtn.click();
    await expect(notEvenCloseBtn).toHaveText(/Not Even Close! \(1\)/);
    await expect(spotOnBtn).toHaveText(/Spot On! \(1\)/);
    await spotOnBtn.click();
    await expect(spotOnBtn).toHaveText(/Spot On! \(2\)/);

    // Private Notes PIN 1234 unlock
    await page.getByRole('button', { name: 'Private Notes' }).click();
    await page
      .getByRole('button', { name: /Unlock Sample Note \(PIN: 1234\)/i })
      .first()
      .click();
    await page.getByLabel('Demo PIN').fill('1234');
    await page.getByRole('button', { name: 'Unlock Private Note' }).click();
    await expect(
      page.getByText(/thank you for keeping our whole crew laughing/i),
    ).toBeVisible();
  });

  test('Full Party + 60s Time-Lock flow across Host, Guest 1 & Guest 2 contexts', async ({
    browser,
  }) => {
    const hostCtx = await browser.newContext();
    const guest1Ctx = await browser.newContext();
    const guest2Ctx = await browser.newContext();

    const hostPage = await hostCtx.newPage();
    const guest1Page = await guest1Ctx.newPage();
    const guest2Page = await guest2Ctx.newPage();

    try {
      // 1. Host creates a 60s Demo Test Mode capsule
      await hostPage.goto('/create');
      await hostPage.locator('#capsule-title').fill('Party Vault 60s E2E');
      await hostPage.getByLabel(/Demo Test Mode/i).click();
      await hostPage.locator('#host-name').fill('MayaHost');
      await hostPage.locator('#host-pin').fill('1234');
      await hostPage.locator('#host-answer').fill('midnight terrace');
      await hostPage.getByRole('button', { name: 'Open Festive Capsule Room' }).click();

      await hostPage.waitForURL('**/c/**');
      await expect(hostPage.getByText('Party Vault 60s E2E')).toBeVisible();
      const slug = new URL(hostPage.url()).pathname.split('/c/')[1]!;
      const roomCodeBadge = await hostPage.getByText(/^Code: [2-9A-HJ-NP-Z]{6}$/).textContent();
      const roomCode = roomCodeBadge!.replace('Code: ', '').trim();

      // 2. Guest 1 joins via 6-char Room Code on `/` and sets a personal alias for Host
      await guest1Page.goto('/');
      await guest1Page.getByLabel('Room Code').fill(roomCode);
      await guest1Page.getByRole('button', { name: 'Enter Room' }).click();
      await guest1Page.waitForURL(`**/c/${slug}`);

      await guest1Page.getByRole('button', { name: /Join Capsule/i }).click();
      await guest1Page.getByPlaceholder('e.g. Priya').fill('AlexGuest');
      await guest1Page.getByPlaceholder('1234').fill('2222');
      await guest1Page.getByPlaceholder('e.g. Childhood street or pet?').fill('Pet?');
      await guest1Page.getByPlaceholder('e.g. Maple Drive').fill('golden retriever');
      await guest1Page.getByRole('button', { name: 'Claim My Spot', exact: true }).click();
      await guest1Page.getByRole('button', { name: 'Close save spot dialog' }).click();

      await guest1Page.getByLabel('Set nickname for MayaHost').click();
      await guest1Page.getByPlaceholder('Private nickname (only you see)').fill('BestieMaya');
      await guest1Page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(guest1Page.getByText('BestieMaya')).toBeVisible();
      // Host should NOT see Guest 1's personal alias
      await expect(hostPage.getByText('BestieMaya')).toHaveCount(0);

      // 3. Guest 2 joins via direct invite URL `/c/<slug>` and wraps 3 photos + audio + prediction + private note
      await guest2Page.goto(`/c/${slug}`);
      await guest2Page.getByRole('button', { name: /Join Capsule/i }).click();
      await guest2Page.getByPlaceholder('e.g. Priya').fill('SamGuest');
      await guest2Page.getByPlaceholder('1234').fill('3333');
      await guest2Page.getByPlaceholder('e.g. Childhood street or pet?').fill('City?');
      await guest2Page.getByPlaceholder('e.g. Maple Drive').fill('sydney harbour');
      await guest2Page.getByRole('button', { name: 'Claim My Spot', exact: true }).click();
      await guest2Page.getByRole('button', { name: 'Close save spot dialog' }).click();

      const pngBuf = buildSamplePngBuffer(64, 64);
      const wavBuf = buildSampleWavBuffer();

      // 3a. 3-photo stack
      await guest2Page.getByRole('button', { name: 'Photo Drop', exact: true }).click();
      await guest2Page
        .locator('input[type="file"]')
        .setInputFiles([
          { name: 'p1.png', mimeType: 'image/png', buffer: pngBuf },
          { name: 'p2.png', mimeType: 'image/png', buffer: pngBuf },
          { name: 'p3.png', mimeType: 'image/png', buffer: pngBuf },
        ]);
      await guest2Page.getByRole('button', { name: 'Wrap & Drop Keepsake' }).click();
      await expect(guest2Page.getByText('3 photos')).toBeVisible({ timeout: 20_000 });

      // 3b. Voice audio clip
      await guest2Page.getByRole('button', { name: 'Voice Note', exact: true }).click();
      await guest2Page
        .locator('input[type="file"]')
        .setInputFiles({ name: 'toast.wav', mimeType: 'audio/wav', buffer: wavBuf });
      await guest2Page.getByRole('button', { name: 'Wrap & Drop Keepsake' }).click();
      await expect(guest2Page.getByText('Voice wish')).toBeVisible({ timeout: 20_000 });

      // 3c. Public Prediction
      await guest2Page.getByRole('button', { name: 'Prediction', exact: true }).click();
      await guest2Page
        .getByPlaceholder('Write a bold prediction for next year...')
        .fill('Sam predicts a road trip up the coast!');
      await guest2Page.getByRole('button', { name: 'Wrap & Drop Keepsake' }).click();
      await expect(guest2Page.getByText('Sealed prediction').first()).toBeVisible({
        timeout: 15_000,
      });

      // 3d. Private Note for AlexGuest ONLY (keepVisibleToSender: false)
      await guest2Page.getByRole('button', { name: 'Private Note', exact: true }).click();
      await guest2Page.getByRole('button', { name: 'AlexGuest', exact: true }).click();
      await guest2Page.getByLabel('Also visible to me on Reveal Day').uncheck();
      await guest2Page
        .getByPlaceholder('Write a heartfelt note...')
        .fill('Secret midnight wish strictly for Alex!');
      await guest2Page.getByRole('button', { name: 'Seal Private Note' }).click();
      await expect(
        guest2Page.getByText('Private Note → AlexGuest'),
      ).toBeVisible({ timeout: 15_000 });

      // 4. Verify pre-unlock zero-leak privacy on Host page (wrapped cards present, zero content)
      await expect(hostPage.getByText('Sealed prediction')).toBeVisible({ timeout: 15_000 });
      await expect(hostPage.getByText('Sam predicts a road trip up the coast!')).toHaveCount(0);
      await expect(hostPage.getByText('Secret midnight wish strictly for Alex!')).toHaveCount(0);

      // Host seals early (5s grace lock -> SEALED) and downloads .ics
      await hostPage.getByRole('button', { name: 'Seal Capsule Early' }).click();
      await expect(hostPage.getByText('SEALING')).toBeVisible({ timeout: 10_000 });
      await expect(hostPage.getByText('Vault Sealed Until Next Celebration')).toBeVisible({
        timeout: 15_000,
      });

      const downloadPromise = hostPage.waitForEvent('download');
      await hostPage.getByRole('button', { name: /Add to Calendar \(\.ics\)/i }).click();
      const icsDownload = await downloadPromise;
      expect(icsDownload.suggestedFilename()).toMatch(/\.ics$/i);

      // 5. Wait for 65s Demo Mode unlockAt countdown to auto-reveal (~55s left after drops)
      await expect(hostPage.getByRole('button', { name: 'Story Mode' })).toBeVisible({
        timeout: 80_000,
      });

      // Story Mode: verify slide transitions & media playback pauses auto-advance BEFORE waiting on guests
      await expect(hostPage.getByText(/1 \/ 3/)).toBeVisible();
      await hostPage.getByRole('button', { name: 'Next', exact: true }).click();
      await expect(hostPage.locator('audio').first()).toBeVisible({ timeout: 10_000 });
      await hostPage.locator('audio').first().evaluate((el) => {
        el.dispatchEvent(new Event('play'));
      });
      await expect(hostPage.getByText(/\(paused for media\)/)).toBeVisible();

      await expect(guest1Page.getByRole('button', { name: 'Story Mode' })).toBeVisible({
        timeout: 20_000,
      });
      await expect(guest2Page.getByRole('button', { name: 'Story Mode' })).toBeVisible({
        timeout: 20_000,
      });

      // 6. Host & Guest 1 vote in Prediction Arena
      await hostPage.getByRole('button', { name: 'Prediction Arena' }).click();
      await expect(hostPage.getByText('Sam predicts a road trip up the coast!')).toBeVisible();
      await hostPage.getByRole('button', { name: /Spot On!/i }).click();
      await expect(hostPage.getByRole('button', { name: /Spot On! \(1\)/i })).toBeVisible();

      await guest1Page.getByRole('button', { name: 'Prediction Arena' }).click();
      await guest1Page.getByRole('button', { name: /Not Even Close!/i }).click();
      await expect(
        guest1Page.getByRole('button', { name: /Not Even Close! \(1\)/i }),
      ).toBeVisible();

      // 7. Strict Private Note visibility ACL check
      await guest1Page.getByRole('button', { name: 'Private Notes' }).click();
      await expect(
        guest1Page.getByText('Secret midnight wish strictly for Alex!'),
      ).toBeVisible();

      await hostPage.getByRole('button', { name: 'Private Notes' }).click();
      await expect(
        hostPage.getByText('No Private Notes were addressed to your spot in this capsule.'),
      ).toBeVisible();

      await guest2Page.getByRole('button', { name: 'Private Notes' }).click();
      await expect(
        guest2Page.getByText('No Private Notes were addressed to your spot in this capsule.'),
      ).toBeVisible();
    } finally {
      await hostCtx.close();
      await guest1Ctx.close();
      await guest2Ctx.close();
    }
  });

  test('Phone-Change Recovery (3 paths + Host), Extend Seal, and Cross-Timezone checks', async ({
    browser,
  }) => {
    const now = Date.now();
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();

    const hostPage = await hostCtx.newPage();
    const guestPage = await guestCtx.newPage();

    let slug = '';
    let saveLink = '';
    try {
      // Create capsule with explicit auto-seal + unlock in Australia/Sydney
      await hostPage.goto('/create');
      await hostPage.locator('#capsule-title').fill('Recovery & TZ Vault');
      await hostPage.locator('#unlock-at').fill(toLocalDateTimeInput(now + 24 * 60 * 60_000));
      await hostPage.locator('#occasion-tz').fill('Australia/Sydney');
      await hostPage.getByLabel(/Schedule an automatic submission cutoff/i).click();
      await hostPage.locator('#seal-at').fill(toLocalDateTimeInput(now + 30 * 60_000));
      await hostPage.locator('#host-name').fill('HostOne');
      await hostPage.locator('#host-pin').fill('1111');
      await hostPage.locator('#host-answer').fill('blue spruce tree');
      await hostPage.getByRole('button', { name: 'Open Festive Capsule Room' }).click();

      await hostPage.waitForURL('**/c/**');
      slug = new URL(hostPage.url()).pathname.split('/c/')[1]!;

      // Host extends seal (+15m)
      const extendResp = hostPage.waitForResponse(
        (r) => r.url().includes('/host/extend-seal') && r.request().method() === 'PATCH',
      );
      await hostPage.getByRole('button', { name: '+15m' }).click();
      expect((await extendResp).status()).toBe(200);
      await expect(hostPage.getByText('Auto-Seal Cutoff')).toBeVisible();

      // Guest joins and captures Personal Save Link + sets personal alias
      await guestPage.goto(`/c/${slug}`);
      await guestPage.getByRole('button', { name: /Join Capsule/i }).click();
      await guestPage.getByPlaceholder('e.g. Priya').fill('PriyaGuest');
      await guestPage.getByPlaceholder('1234').fill('2468');
      await guestPage.getByPlaceholder('e.g. Childhood street or pet?').fill('Street?');
      await guestPage.getByPlaceholder('e.g. Maple Drive').fill('Maple Drive');
      await guestPage.getByRole('button', { name: 'Claim My Spot', exact: true }).click();

      // Copy save link from Save Spot modal clipboard via granting permissions or intercepting writeText
      await guestCtx.grantPermissions(['clipboard-read', 'clipboard-write']);
      await guestPage.getByRole('button', { name: 'Copy Personal Save Link' }).click();
      saveLink = await guestPage.evaluate(() => navigator.clipboard.readText());
      expect(saveLink).toContain(`?key=`);
      await guestPage.getByRole('button', { name: 'Close save spot dialog' }).click();

      await guestPage.getByLabel('Set nickname for HostOne').click();
      await guestPage.getByPlaceholder('Private nickname (only you see)').fill('CoachHost');
      await guestPage.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(guestPage.getByText('CoachHost')).toBeVisible();
    } finally {
      await hostCtx.close();
      await guestCtx.close();
    }

    // Recovery Path 1: ?key= link opens and strips ?key= immediately
    const rec1Ctx = await browser.newContext();
    const rec1Page = await rec1Ctx.newPage();
    try {
      await rec1Page.goto(saveLink);
      await expect(rec1Page.getByText('PriyaGuest (MEMBER)')).toBeVisible();
      expect(rec1Page.url()).not.toContain('?key=');
      await expect(rec1Page.getByText('CoachHost')).toBeVisible();
    } finally {
      await rec1Ctx.close();
    }

    // Recovery Path 2: Reclaim + PIN
    const rec2Ctx = await browser.newContext();
    const rec2Page = await rec2Ctx.newPage();
    try {
      await rec2Page.goto(`/c/${slug}`);
      await rec2Page.getByRole('button', { name: /Reclaim My Spot/i }).click();
      const dialog2 = rec2Page.getByRole('dialog', { name: 'Reclaim your spot' });
      await dialog2.locator('select').selectOption({ label: 'PriyaGuest' });
      await dialog2.locator('input[type="password"]').fill('2468');
      await dialog2.getByRole('button', { name: 'Unlock My Spot' }).click();
      await expect(rec2Page.getByText('PriyaGuest (MEMBER)')).toBeVisible();
      await expect(rec2Page.getByText('CoachHost')).toBeVisible();
    } finally {
      await rec2Ctx.close();
    }

    // Recovery Path 3: Forgot PIN -> mixed-case spaced Answer Phrase -> old PIN fails, new PIN works
    const rec3Ctx = await browser.newContext();
    const rec3Page = await rec3Ctx.newPage();
    try {
      await rec3Page.goto(`/c/${slug}`);
      await rec3Page.getByRole('button', { name: /Reclaim My Spot/i }).click();
      const dialog3 = rec3Page.getByRole('dialog', { name: 'Reclaim your spot' });
      await dialog3.locator('select').selectOption({ label: 'PriyaGuest' });
      await dialog3.getByRole('button', { name: /Forgot PIN/i }).click();
      await expect(dialog3.getByText(/Street\?/)).toBeVisible();
      await dialog3
        .locator('input:not([type="password"]):not([type="checkbox"])')
        .fill('   MAPLE   drive  ');
      await dialog3.locator('input[type="password"]').fill('5678');
      await dialog3.getByRole('button', { name: 'Reset PIN & Sign In' }).click();
      await expect(rec3Page.getByText('PriyaGuest (MEMBER)')).toBeVisible();
      await rec3Page.getByRole('button', { name: 'Log out of this device' }).click();

      // Old PIN fails
      await rec3Page.getByRole('button', { name: /Reclaim My Spot/i }).click();
      const dialog3b = rec3Page.getByRole('dialog', { name: 'Reclaim your spot' });
      await dialog3b.locator('select').selectOption({ label: 'PriyaGuest' });
      await dialog3b.locator('input[type="password"]').fill('2468');
      await dialog3b.getByRole('button', { name: 'Unlock My Spot' }).click();
      await expect(dialog3b.getByText(/Invalid/i)).toBeVisible();

      // New PIN succeeds and alias persists
      await dialog3b.locator('input[type="password"]').fill('5678');
      await dialog3b.getByRole('button', { name: 'Unlock My Spot' }).click();
      await expect(rec3Page.getByText('PriyaGuest (MEMBER)')).toBeVisible();
      await expect(rec3Page.getByText('CoachHost')).toBeVisible();
    } finally {
      await rec3Ctx.close();
    }

    // Host Forgot PIN Recovery + Old vs New Host PIN verification + Grace Warning Seal
    const hostRecCtx = await browser.newContext();
    const hostRecPage = await hostRecCtx.newPage();
    try {
      await hostRecPage.goto(`/c/${slug}`);
      await hostRecPage.getByRole('button', { name: /Reclaim My Spot/i }).click();
      const dialogH = hostRecPage.getByRole('dialog', { name: 'Reclaim your spot' });
      await dialogH.getByRole('button', { name: /Forgot PIN/i }).click();
      await dialogH
        .locator('input:not([type="password"]):not([type="checkbox"])')
        .fill('BLUE   Spruce   Tree');
      await dialogH.locator('input[type="password"]').fill('9999');
      await dialogH.getByRole('button', { name: 'Reset PIN & Sign In' }).click();
      await expect(hostRecPage.getByText('HostOne (HOST)')).toBeVisible();

      // Verify old Host PIN fails & new Host PIN works
      await hostRecPage.getByRole('button', { name: 'Log out of this device' }).click();
      await hostRecPage.getByRole('button', { name: /Reclaim My Spot/i }).click();
      const dialogH2 = hostRecPage.getByRole('dialog', { name: 'Reclaim your spot' });
      await dialogH2.locator('input[type="password"]').fill('1111');
      await dialogH2.getByRole('button', { name: 'Unlock My Spot' }).click();
      await expect(dialogH2.getByText(/Invalid/i)).toBeVisible();
      await dialogH2.locator('input[type="password"]').fill('9999');
      await dialogH2.getByRole('button', { name: 'Unlock My Spot' }).click();
      await expect(hostRecPage.getByText('HostOne (HOST)')).toBeVisible();

      // Active-Upload Seal Grace Warning Modal check:
      // Guest holds an ACTIVE presigned upload open while Host triggers Seal Capsule Early
      await hostRecPage.evaluate(async () => {
        const res = await fetch('/api/capsules/resolve/' + window.location.pathname.split('/c/')[1]);
        const { capsuleId } = (await res.json()) as { capsuleId: string };
        await fetch(`/api/capsules/${capsuleId}/uploads/presign`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Capsule-Client': '1' },
          body: JSON.stringify({
            kind: 'ITEM',
            mediaCategory: 'PHOTO',
            mimeType: 'image/png',
            sizeBytes: 1024,
          }),
        });
      });

      // Add 1 quick committed item first so capsule is not empty
      await hostRecPage.getByRole('button', { name: 'Prediction', exact: true }).click();
      await hostRecPage
        .getByPlaceholder('Write a bold prediction for next year...')
        .fill('Committed item before grace check');
      await hostRecPage.getByRole('button', { name: 'Wrap & Drop Keepsake' }).click();
      await expect(hostRecPage.getByText('Sealed prediction')).toBeVisible();

      await hostRecPage.getByRole('button', { name: 'Seal Capsule Early' }).click();
      await expect(hostRecPage.getByText('Active Uploads in Progress')).toBeVisible();
      await expect(
        hostRecPage.getByRole('dialog').getByText('HostOne'),
      ).toBeVisible();
      await hostRecPage.getByRole('button', { name: 'Start 90s Grace Seal' }).click();
      await expect(hostRecPage.getByText('SEALING')).toBeVisible({ timeout: 10_000 });
      // Wait for SEALED so unlockAt timer ('Next-Year Unlock') renders consistently across all 3 timezones
      await expect(hostRecPage.getByText('Vault Sealed Until Next Celebration')).toBeVisible({
        timeout: 105_000,
      });
    } finally {
      await hostRecCtx.close();
    }

    // Cross-Timezone check across Asia/Kolkata, America/Los_Angeles, Australia/Sydney
    const tzs = ['Asia/Kolkata', 'America/Los_Angeles', 'Australia/Sydney'] as const;
    const tzContexts = await Promise.all(
      tzs.map((timezoneId) => browser.newContext({ timezoneId })),
    );
    try {
      const tzPages = await Promise.all(tzContexts.map((c) => c.newPage()));
      await Promise.all(tzPages.map((p) => p.goto(`/c/${slug}`)));
      // Asia/Kolkata and America/Los_Angeles show explicit dual Occasion badge
      await expect(tzPages[0]!.getByText(/Occasion \(Australia\/Sydney\)/).first()).toBeVisible();
      await expect(tzPages[1]!.getByText(/Occasion \(Australia\/Sydney\)/).first()).toBeVisible();
      // Australia/Sydney shows capsule occasion header without duplicate diff line
      await expect(tzPages[2]!.getByText('Australia/Sydney').first()).toBeVisible();

      const dayHrTexts = await Promise.all(
        tzPages.map(async (p) => {
          const days = await p.locator('.font-mono .text-2xl').nth(0).textContent();
          const hrs = await p.locator('.font-mono .text-2xl').nth(1).textContent();
          return `${days}d:${hrs}h`;
        }),
      );
      expect(dayHrTexts[0]).toBe('0d:23h');
      expect(new Set(dayHrTexts).size).toBe(1);
    } finally {
      await Promise.all(tzContexts.map((c) => c.close()));
    }
  });
});
