import { expect, test } from '@playwright/test';
import { TEST_USER_EMAIL, TEST_USER_PASSWORD } from './auth-constants.ts';
import { setContacts } from './support.ts';

const MOCK = 'http://127.0.0.1:4174';

async function checkRequests(request: { get: (url: string) => Promise<{ json: () => Promise<unknown> }> }): Promise<number> {
	const response = await request.get(`${MOCK}/requests`);
	return ((await response.json()) as { checks: number }).checks;
}

test('logging in checks for updates; download shows progress, and Settings offers the restart after dismissing', async ({
	browser,
	request
}) => {
	setContacts();
	const before = await checkRequests(request);

	// A signed-out browser so the login form actually runs (login triggers the update check).
	const context = await browser.newContext();
	await context.clearCookies(); // drop the shared session that the config's storageState sets
	await context.addCookies([
		{ name: 'locale', value: 'en', url: 'http://127.0.0.1:4173/' },
		{ name: 'cookie-notice', value: 'dismissed', url: 'http://127.0.0.1:4173/' },
		{ name: 'two-factor-notice', value: 'dismissed', url: 'http://127.0.0.1:4173/' }
	]);
	const page = await context.newPage();
	await page.goto('/login');
	await page.getByLabel('Email').fill(TEST_USER_EMAIL);
	await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
	await page.getByRole('button', { name: 'Log in' }).click();
	await expect(page).toHaveURL('/');

	// The login kicked off a release check, and the newer mock release shows the navbar icon.
	await expect.poll(() => checkRequests(request)).toBeGreaterThan(before);
	const updateButton = page.getByRole('button', { name: 'Update available' });
	await expect(updateButton).toBeVisible();

	await updateButton.click();
	// The dialog's accessible name follows its heading (Update available → Downloading → Update ready),
	// so locate the open dialog itself rather than by name.
	const dialog = page.locator('dialog[open]');
	await expect(dialog).toContainText('Update available');
	await expect(dialog).toContainText('v9.9.9');
	await expect(dialog).toContainText('What’s new');
	await expect(dialog.getByRole('heading', { name: "What's Changed" })).toBeVisible();
	await expect(dialog).toContainText('Test release notes.');

	await dialog.getByRole('button', { name: 'Download' }).click();
	// The mock asset streams in slowly enough to observe the progress bar and the downloading heading.
	await expect(dialog.getByRole('heading', { name: 'Downloading update' })).toBeVisible();
	await expect(dialog.getByRole('progressbar', { name: 'Downloading update' })).toBeVisible();

	// When finished, the dialog offers the restart.
	await expect(dialog.getByRole('heading', { name: 'Update ready' })).toBeVisible({ timeout: 15_000 });
	await expect(dialog.getByRole('button', { name: 'Restart now' })).toBeVisible();

	// Dismissing the dialog keeps the update ready: the icon and Settings both offer the restart.
	await dialog.getByRole('button', { name: 'Later' }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByRole('button', { name: 'Update ready' })).toBeVisible();

	const groupList = page.getByRole('complementary', { name: 'Group list' });
	await groupList.getByRole('button', { name: 'Settings' }).click();
	const settings = page.getByRole('dialog', { name: 'Settings' });
	await settings.getByRole('tab', { name: 'Updates' }).click();
	await expect(settings).toContainText('Version v9.9.9 is ready. Restart Xenia to apply it.');
	await expect(settings.getByRole('button', { name: 'Restart now' })).toBeVisible();
	await expect(settings.getByRole('button', { name: 'Check for updates' })).toBeDisabled();

	await context.close();
});
