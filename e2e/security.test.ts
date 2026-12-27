import { expect, test } from '@playwright/test';
import { TEST_USER_PASSWORD } from './auth-constants.ts';
import { setContacts } from './support.ts';

test('Security tab changes the password, signs out other devices and shows the 2FA section', async ({ page }) => {
	setContacts();
	await page.goto('/');
	await page.getByRole('complementary', { name: 'Group list' }).getByRole('button', { name: 'Settings' }).click();
	const dialog = page.getByRole('dialog', { name: 'Settings' });

	await dialog.getByRole('tab', { name: 'Security' }).click();
	await expect(dialog.getByRole('heading', { name: 'Password' })).toBeVisible();
	await expect(dialog.getByRole('heading', { name: 'Two-factor authentication' })).toBeVisible();
	await expect(dialog.getByRole('button', { name: 'Enable' })).toBeVisible();

	const current = dialog.getByLabel('Current password');
	const next = dialog.getByLabel('New password', { exact: true });
	const confirm = dialog.getByLabel('Confirm password', { exact: true });
	const submit = dialog.getByRole('button', { name: 'Change password' });

	// Wrong current password is rejected.
	await current.fill('wrong-current-password');
	await next.fill('new-password-123');
	await confirm.fill('new-password-123');
	await submit.click();
	await expect(dialog.getByRole('alert')).toContainText('Current password is incorrect.');

	// Mismatched confirmation is caught before the request.
	await current.fill(TEST_USER_PASSWORD);
	await confirm.fill('different-password');
	await submit.click();
	await expect(dialog.getByRole('alert')).toContainText('Passwords do not match.');

	let changed = false;
	try {
		await confirm.fill('new-password-123');
		await submit.click();
		await expect(dialog.getByRole('status')).toContainText('Password changed. Other devices were signed out.');
		changed = true;

		// Change it back so the shared test account keeps its password for other tests.
		await current.fill('new-password-123');
		await next.fill(TEST_USER_PASSWORD);
		await confirm.fill(TEST_USER_PASSWORD);
		await submit.click();
		await expect(dialog.getByRole('status')).toContainText('Password changed.');
		changed = false;
	} finally {
		if (changed) {
			// Best-effort restore if an assertion failed after the password was changed.
			await page.evaluate(
				async (password) => {
					await fetch('/account/password', {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({
							currentPassword: 'new-password-123',
							newPassword: password,
							confirmPassword: password
						})
					});
				},
				TEST_USER_PASSWORD
			);
		}
	}
});
