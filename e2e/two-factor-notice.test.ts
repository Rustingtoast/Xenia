import { expect, test } from '@playwright/test';
import { setContacts } from './support.ts';

// The shared storage state has the notice dismissed; this test brings it back.
test.describe('the one-time two-factor authentication notice', () => {
	test.beforeEach(async ({ page }) => {
		setContacts();
		await page.context().clearCookies({ name: 'two-factor-notice' });
		await page.goto('/');
		await expect(page.getByRole('region', { name: 'Two-factor authentication is now available' })).toBeVisible();
	});

	test('opens Settings directly on the 2FA section and can be dismissed for good', async ({ page }) => {
		const notice = page.getByRole('region', { name: 'Two-factor authentication is now available' });

		await notice.getByRole('button', { name: 'Go to settings' }).click();
		const dialog = page.getByRole('dialog', { name: 'Settings' });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByRole('tab', { name: 'Security' })).toHaveAttribute('aria-selected', 'true');
		await expect(dialog.getByRole('heading', { name: 'Two-factor authentication' })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();

		await notice.getByRole('button', { name: 'Dismiss' }).click();
		await expect(notice).toHaveCount(0);
		await page.reload();
		await expect(notice).toHaveCount(0); // not even rendered by the server
	});
});
