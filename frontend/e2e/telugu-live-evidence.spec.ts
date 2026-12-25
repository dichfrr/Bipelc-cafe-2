import { expect, test } from '@playwright/test';
import { E2E_BASE_URL } from './helpers/urls';
import { E2E_PASSWORD, loginWithPassword } from './helpers/test-auth';

test.describe('Persian-only interface', () => {
  test('setup is Persian-only', async ({ page }) => {
    await page.goto(`${E2E_BASE_URL}/setup`);

    await expect(page.locator('html')).toHaveAttribute('lang', 'fa-IR');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByText('کشور خود را برگزینید')).toBeVisible();
    await expect(page.getByText('زبان خود را برگزینید')).toHaveCount(0);
    await expect(
      page.getByRole('button', {
        name: /English|Español|Português|తెలుగు/,
      }),
    ).toHaveCount(0);
  });

  test('settings hides language choices', async ({ page }) => {
    await loginWithPassword(page, 'owner@flo.local', E2E_PASSWORD);
    await page.goto(`${E2E_BASE_URL}/settings`);

    await expect(page.locator('html')).toHaveAttribute('lang', 'fa-IR');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByText('انگلیسی (EN)')).toHaveCount(0);
    await expect(page.getByText('اسپانیایی (ES)')).toHaveCount(0);
    await expect(page.getByText('پرتغالی (PT)')).toHaveCount(0);
  });
});
