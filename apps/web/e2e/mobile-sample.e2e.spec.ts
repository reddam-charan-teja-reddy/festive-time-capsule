import { expect, test } from '@playwright/test';

test.describe('Mobile 390x844 layout & accessibility checks', () => {
  test('Home and Sample pages render without horizontal overflow and keep >=44px targets', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByText('Start a Festive Capsule')).toBeVisible();

    const homeOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(homeOverflow).toBe(true);

    const startBox = await page
      .getByRole('link', { name: /Start a Festive Capsule/i })
      .boundingBox();
    expect(startBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    await page.goto('/create');
    await expect(page.getByText('Create a Festive Time Capsule')).toBeVisible();
    const createOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(createOverflow).toBe(true);
    const submitBox = await page
      .getByRole('button', { name: 'Open Festive Capsule Room' })
      .boundingBox();
    expect(submitBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    await page.goto('/sample');
    await expect(page.getByText('Winter Hearth 2025 → 2026 Reunion')).toBeVisible();
    const sampleOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(sampleOverflow).toBe(true);

    // Also inspect /c/sample-winter-hearth-2026 mobile layout and action bar targets
    await page.goto('/c/sample-winter-hearth-2026');
    await expect(page.getByText('Winter Hearth 2025 → 2026 Reunion')).toBeVisible();
    const roomOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(roomOverflow).toBe(true);
    const storyBtnBox = await page.getByRole('button', { name: 'Story Mode' }).boundingBox();
    expect(storyBtnBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  });
});
