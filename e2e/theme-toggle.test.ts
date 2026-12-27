import { expect, test, type Page } from '@playwright/test';
import { setContacts } from './support.ts';

// playwright.config.ts makes the browser report a light system theme, so "system" means light here.
test('follows the system theme until toggled, remembers the choice, and can go back to the system theme', async ({ page }) => {
	setContacts();
	const htmlTheme = () => page.evaluate(() => document.documentElement.dataset.theme ?? null);
	const savedTheme = () => page.evaluate(() => localStorage.getItem('theme'));

	await page.goto('/');
	expect(await htmlTheme()).toBeNull();

	await page.getByRole('button', { name: 'Switch to dark mode' }).click();
	await expect(page.getByRole('button', { name: 'Switch to light mode' })).toBeVisible();
	expect(await htmlTheme()).toBe('dark');
	expect(await savedTheme()).toBe('dark');

	await page.reload();
	expect(await htmlTheme()).toBe('dark'); // applied before first paint by src/app.html
	await page.getByRole('button', { name: 'Switch to light mode' }).click();

	await expect(page.getByRole('button', { name: 'Switch to dark mode' })).toBeVisible();
	expect(await htmlTheme()).toBeNull(); // back to following the system
	expect(await savedTheme()).toBeNull();
});

async function openSettings(page: Page) {
	await page.getByRole('complementary', { name: 'Group list' }).getByRole('button', { name: 'Settings' }).click();
	const dialog = page.getByRole('dialog', { name: 'Settings' });
	await expect(dialog).toBeVisible();
	return dialog;
}

test('picking a theme in Settings applies at once, persists, and keeps light/dark independent', async ({ page }) => {
	setContacts();
	const htmlTheme = () => page.evaluate(() => document.documentElement.dataset.theme ?? null);
	const savedTheme = () => page.evaluate(() => localStorage.getItem('theme'));
	const savedScheme = () => page.evaluate(() => localStorage.getItem('colorScheme'));

	await page.goto('/');
	let dialog = await openSettings(page);
	const themeSelect = dialog.getByRole('combobox', { name: 'Theme' });
	await expect(themeSelect).toHaveValue('default');
	await expect(dialog.getByRole('radio', { name: 'System' })).toBeChecked();

	// Picking a colour scheme while following the system applies its light variant (system is light).
	await themeSelect.selectOption('nord');
	expect(await htmlTheme()).toBe('nord');
	expect(await savedScheme()).toBe('nord');
	await expect(dialog.getByRole('radio', { name: 'System' })).toBeChecked();

	// Dark mode in Settings switches to the dark variant of the same scheme.
	await dialog.getByRole('radio', { name: 'Dark' }).click();
	expect(await htmlTheme()).toBe('nord-dark');
	expect(await savedTheme()).toBe('dark');
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();

	// Both choices survive a reload and are applied before first paint.
	await page.reload();
	expect(await htmlTheme()).toBe('nord-dark');
	expect(await savedTheme()).toBe('dark');
	expect(await savedScheme()).toBe('nord');

	// Light mode in Settings switches to the light variant, and the top-bar toggle stays in sync.
	dialog = await openSettings(page);
	await dialog.getByRole('radio', { name: 'Light' }).click();
	expect(await htmlTheme()).toBe('nord');
	expect(await savedTheme()).toBe('light');
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();

	await page.getByRole('button', { name: 'Switch to dark mode' }).click();
	expect(await htmlTheme()).toBe('nord-dark');
	expect(await savedTheme()).toBe('dark');

	dialog = await openSettings(page);
	await expect(dialog.getByRole('combobox', { name: 'Theme' })).toHaveValue('nord');
	await expect(dialog.getByRole('radio', { name: 'Dark' })).toBeChecked();

	// System clears the saved light/dark choice, but the colour scheme still resolves to the OS mode.
	await dialog.getByRole('radio', { name: 'System' }).click();
	expect(await savedTheme()).toBeNull();
	expect(await htmlTheme()).toBe('nord');
	await page.emulateMedia({ colorScheme: 'dark' });
	await expect.poll(htmlTheme).toBe('nord-dark');
	await page.emulateMedia({ colorScheme: 'light' });
	await expect.poll(htmlTheme).toBe('nord');

	// Clicking the top-bar toggle from System light saves the dark choice while keeping the scheme.
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await page.getByRole('button', { name: 'Switch to dark mode' }).click();
	expect(await htmlTheme()).toBe('nord-dark');
	expect(await savedTheme()).toBe('dark');
	dialog = await openSettings(page);

	// Dracula has its own pair: dracula (dark) and dracula-light (light).
	await expect(dialog.getByRole('radio', { name: 'Dark' })).toBeChecked();
	await dialog.getByRole('combobox', { name: 'Theme' }).selectOption('dracula');
	expect(await htmlTheme()).toBe('dracula');
	await dialog.getByRole('radio', { name: 'Light' }).click();
	expect(await htmlTheme()).toBe('dracula-light');
	await expect(dialog.getByRole('radio', { name: 'Light' })).toBeChecked();
});

test('a chosen theme follows the system when Appearance is set to System', async ({ page }) => {
	setContacts();
	const htmlTheme = () => page.evaluate(() => document.documentElement.dataset.theme ?? null);

	await page.emulateMedia({ colorScheme: 'dark' });
	await page.goto('/');
	expect(await htmlTheme()).toBeNull(); // default scheme: CSS follows the OS

	const dialog = await openSettings(page);
	await dialog.getByRole('combobox', { name: 'Theme' }).selectOption('cupcake');
	expect(await htmlTheme()).toBe('cupcake-dark'); // dark variant for the dark system theme

	await page.emulateMedia({ colorScheme: 'light' });
	await expect.poll(htmlTheme).toBe('cupcake');
	await page.emulateMedia({ colorScheme: 'dark' });
	await expect.poll(htmlTheme).toBe('cupcake-dark');

	await dialog.getByRole('combobox', { name: 'Theme' }).selectOption('sunset');
	expect(await htmlTheme()).toBe('sunset');
	await page.emulateMedia({ colorScheme: 'light' });
	await expect.poll(htmlTheme).toBe('sunset-light');
});
