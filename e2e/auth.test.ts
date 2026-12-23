import { expect, test } from '@playwright/test';
import { TEST_USER_EMAIL, TEST_USER_PASSWORD } from './auth-constants.ts';
import { PREFERENCE_COOKIES } from './support.ts';

// The login/register pages are only reachable signed out, so these tests drop the shared session
// (but keep English picked and the cookie notice dismissed).
test.use({ storageState: { cookies: PREFERENCE_COOKIES, origins: [] } });

test('an unauthenticated visitor is sent to the login page', async ({ page }) => {
	await page.goto('/');
	await expect(page).toHaveURL(/\/login/);
	await expect(page.getByRole('heading', { name: 'Log in to Xenia' })).toBeVisible();
});

test('an unauthenticated visitor cannot export contacts', async ({ page }) => {
	const response = await page.request.post('/contacts/export', {
		headers: { 'content-type': 'application/json' },
		data: '{}'
	});
	expect(response.status()).toBe(401);
});

test('an unauthenticated visitor cannot change passwords', async ({ page }) => {
	const response = await page.request.post('/account/password', {
		headers: { 'content-type': 'application/json' },
		data: JSON.stringify({ currentPassword: 'x', newPassword: 'new-password-123', confirmPassword: 'new-password-123' })
	});
	expect(response.status()).toBe(401);
});

test('registering creates an account, signs in, and starts an empty phone book', async ({ page }) => {
	const email = `new-${Date.now()}@xenia.local`;
	await page.goto('/register');
	await page.getByLabel('Email').fill(email);
	await page.getByLabel('Password', { exact: true }).fill('password-123');
	await page.getByLabel('Confirm password').fill('password-123');
	await page.getByRole('button', { name: 'Register' }).click();

	await expect(page).toHaveURL('/');
	await expect(page.locator('#contact-count')).toHaveText('0 contacts');
	await expect(page.getByText('No contacts yet.')).toBeVisible();
	// The account dropdown (person icon) shows the signed-in email.
	await page.getByRole('button', { name: 'Account' }).click();
	await expect(page.getByText(email)).toBeVisible();
});

test('registering rejects a taken email', async ({ page }) => {
	await page.goto('/register');
	await page.getByLabel('Email').fill(TEST_USER_EMAIL);
	await page.getByLabel('Password', { exact: true }).fill('password-123');
	await page.getByLabel('Confirm password').fill('password-123');
	await page.getByRole('button', { name: 'Register' }).click();
	await expect(page.getByText('That email is already registered.')).toBeVisible();
});

test('registering rejects mismatched passwords', async ({ page }) => {
	await page.goto('/register');
	await page.getByLabel('Email').fill('fresh@xenia.local');
	await page.getByLabel('Password', { exact: true }).fill('password-123');
	await page.getByLabel('Confirm password').fill('different-password');
	await page.getByRole('button', { name: 'Register' }).click();
	await expect(page.getByText('Passwords do not match.')).toBeVisible();
});

test('logging in with a wrong password shows an error', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Email').fill(TEST_USER_EMAIL);
	await page.getByLabel('Password').fill('wrong-password');
	await page.getByRole('button', { name: 'Log in' }).click();

	await expect(page.getByText('Incorrect email or password.')).toBeVisible();
	await expect(page).toHaveURL(/\/login/);
});

test('logging in and logging out', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Email').fill(TEST_USER_EMAIL);
	await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
	await page.getByRole('button', { name: 'Log in' }).click();

	await expect(page).toHaveURL('/');
	await expect(page.locator('#contact-count')).toBeVisible();

	await page.getByRole('button', { name: 'Account' }).click();
	await page.getByRole('button', { name: 'Log out' }).click();
	await expect(page).toHaveURL(/\/login/);
});
