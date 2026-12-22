import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { setContacts } from './support.ts';

test('Export downloads the phone book as an Excel file; PDF is still a placeholder', async ({ page }) => {
	setContacts();
	await page.goto('/');
	const groupList = page.getByRole('complementary', { name: 'Group list' });

	await groupList.getByRole('button', { name: 'Export' }).click();
	const dialog = page.getByRole('dialog', { name: 'Export' });
	await expect(dialog).toBeVisible();
	await expect(dialog.getByRole('radio', { name: 'Excel (.xlsx)' })).toBeChecked();
	await expect(dialog.getByRole('textbox', { name: 'Save location' })).toHaveValue('Downloads');

	await dialog.getByRole('radio', { name: 'PDF (.pdf)' }).check();
	await expect(dialog.getByRole('button', { name: 'Export PDF (.pdf)' })).toBeDisabled(); // placeholder
	await expect(dialog.getByRole('note')).toContainText('PDF export is not available yet.');

	await dialog.getByRole('radio', { name: 'Excel (.xlsx)' }).check();
	const excelButton = dialog.getByRole('button', { name: 'Export Excel (.xlsx)' });
	await expect(excelButton).toBeEnabled();
	const [download] = await Promise.all([page.waitForEvent('download'), excelButton.click()]);
	expect(download.suggestedFilename()).toMatch(/^xenia-phonebook-\d{4}-\d{2}-\d{2}\.xlsx$/);
	const path = await download.path();
	expect(path).toBeTruthy();
	expect(readFileSync(path!).subarray(0, 2).toString()).toBe('PK');
	// The sheet has the header row in order and all four test contacts (including the Ärzte number).
	const sheet = execFileSync('unzip', ['-p', path!, 'xl/worksheets/sheet1.xml'], { encoding: 'utf8' });
	const headers = ['Phone number', 'Group', 'Location', 'Description', 'Added'];
	const headerPositions = headers.map((header) => sheet.indexOf(`>${header}</t>`));
	expect(headerPositions.every((position) => position >= 0)).toBe(true);
	expect([...headerPositions].sort((a, b) => a - b)).toEqual(headerPositions);
	expect((sheet.match(/<row /g) ?? []).length).toBe(5); // header + 4 contacts
	for (const value of ['+1 555-0101', '(555) 010-0113', '555 0130', '112', 'Family', 'Work', 'Ärzte']) {
		expect(sheet).toContain(value);
	}
	await expect(dialog).toBeHidden();
});

test('Settings has the language menu and lists dark mode', async ({ page }) => {
	setContacts();
	await page.goto('/');

	await page.getByRole('complementary', { name: 'Group list' }).getByRole('button', { name: 'Settings' }).click();
	const dialog = page.getByRole('dialog', { name: 'Settings' });
	await expect(dialog).toContainText('Dark mode');
	await expect(dialog.getByRole('combobox', { name: 'Language' })).toHaveValue('en');

	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
});

test.describe('on phones', () => {
	test.use({ viewport: { width: 390, height: 800 } });

	test('Export and Settings sit at the bottom of the Group list; Escape closes only the dialog', async ({ page }) => {
		setContacts();
		await page.goto('/');
		const groupList = page.getByRole('complementary', { name: 'Group list' });
		await page.getByRole('button', { name: 'Open group list' }).click();

		const exportButton = groupList.getByRole('button', { name: 'Export' });
		const settingsButton = groupList.getByRole('button', { name: 'Settings' });
		const [exportBox, settingsBox, listBox] = await Promise.all([
			exportButton.boundingBox(),
			settingsButton.boundingBox(),
			groupList.boundingBox()
		]);
		expect(exportBox!.y).toBeLessThan(settingsBox!.y); // Export above Settings
		expect(listBox!.y + listBox!.height - (settingsBox!.y + settingsBox!.height)).toBeLessThan(24); // at the bottom

		await settingsButton.click();
		await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
		await page.keyboard.press('Escape');

		await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
		await expect(groupList).toBeVisible();
	});
});
