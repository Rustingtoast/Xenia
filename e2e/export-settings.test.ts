import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { STANDARD_CONTACTS, setContacts } from './support.ts';

/** Decompresses the PDF's content streams to text, to check which contacts were exported. */
function pdfContent(pdf: Uint8Array): string {
	const buffer = Buffer.from(pdf);
	const marker = Buffer.from('stream\n');
	const endMarker = Buffer.from('\nendstream');
	const streams: string[] = [];
	let position = 0;
	for (;;) {
		const start = buffer.indexOf(marker, position);
		if (start < 0) return streams.join('\n');
		const dataStart = start + marker.length;
		const end = buffer.indexOf(endMarker, dataStart);
		if (end < 0) throw new Error('unterminated PDF stream');
		streams.push(inflateSync(buffer.subarray(dataStart, end)).toString('latin1'));
		position = end + endMarker.length;
	}
}

test('Export downloads the phone book as Excel, CSV or PDF', async ({ page }) => {
	setContacts();
	await page.goto('/');
	const groupList = page.getByRole('complementary', { name: 'Group list' });

	await groupList.getByRole('button', { name: 'Export' }).click();
	const dialog = page.getByRole('dialog', { name: 'Export' });
	await expect(dialog).toBeVisible();
	await expect(dialog.getByRole('radio', { name: 'Excel (.xlsx)' })).toBeChecked();
	await expect(dialog.getByRole('radio', { name: 'CSV (.csv)' })).toBeVisible();
	await expect(dialog.getByRole('radio', { name: 'PDF (.pdf)' })).toBeVisible();
	await expect(dialog.getByRole('searchbox', { name: 'Search contacts' })).toBeVisible();
	await expect(dialog.getByRole('checkbox', { name: 'Group' })).toBeChecked();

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
	const headers = ['Group', 'Label', 'Subgroup', 'Phone number', 'Description', 'Fields'];
	const headerPositions = headers.map((header) => sheet.indexOf(`>${header}</t>`));
	expect(headerPositions.every((position) => position >= 0)).toBe(true);
	expect([...headerPositions].sort((a, b) => a - b)).toEqual(headerPositions);
	expect((sheet.match(/<row /g) ?? []).length).toBe(5); // header + 4 contacts
	for (const value of ['+1 555-0101', '(555) 010-0113', '555 0130', '112', 'Family', 'Work', 'Ärzte']) {
		expect(sheet).toContain(value);
	}
	await expect(dialog).toBeHidden();

	// CSV export: UTF-8 BOM, header row and all four contacts.
	await groupList.getByRole('button', { name: 'Export' }).click();
	await expect(dialog).toBeVisible();
	await dialog.getByRole('radio', { name: 'CSV (.csv)' }).check();
	const csvButton = dialog.getByRole('button', { name: 'Export CSV (.csv)' });
	await expect(csvButton).toBeEnabled();
	const [csvDownload] = await Promise.all([page.waitForEvent('download'), csvButton.click()]);
	expect(csvDownload.suggestedFilename()).toMatch(/^xenia-phonebook-\d{4}-\d{2}-\d{2}\.csv$/);
	const csvPath = await csvDownload.path();
	expect(csvPath).toBeTruthy();
	const csv = readFileSync(csvPath!, 'utf8');
	expect(csv.startsWith('\uFEFFGroup,Label,Subgroup,Phone number,Description,Fields\r\n')).toBe(true);
	expect(csv.split('\r\n').filter(Boolean)).toHaveLength(5); // header + 4 contacts
	for (const value of ['+1 555-0101', '(555) 010-0113', '555 0130', '112', 'Family', 'Work', 'Ärzte']) {
		expect(csv).toContain(value);
	}
	await expect(dialog).toBeHidden();

	// PDF export: a valid PDF file with pages.
	await groupList.getByRole('button', { name: 'Export' }).click();
	await expect(dialog).toBeVisible();
	await dialog.getByRole('radio', { name: 'PDF (.pdf)' }).check();
	const pdfButton = dialog.getByRole('button', { name: 'Export PDF (.pdf)' });
	await expect(pdfButton).toBeEnabled();
	const [pdfDownload] = await Promise.all([page.waitForEvent('download'), pdfButton.click()]);
	expect(pdfDownload.suggestedFilename()).toMatch(/^xenia-phonebook-\d{4}-\d{2}-\d{2}\.pdf$/);
	const pdfPath = await pdfDownload.path();
	expect(pdfPath).toBeTruthy();
	const pdf = readFileSync(pdfPath!);
	expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
	expect(pdf.subarray(-6).toString()).toContain('%%EOF');
	expect(pdf.toString('latin1')).toMatch(/\/Type \/Page /);
	await expect(dialog).toBeHidden();
});

test('Export filters the downloaded file by search and field, starting from the list filter', async ({ page }) => {
	setContacts([...STANDARD_CONTACTS, { groupName: 'Bernese Club', label: 'Thun', phoneNumber: '555 0161' }]);
	await page.goto('/?q=bern&f=group'); // the list shows only the group "Bernese Club"
	const groupList = page.getByRole('complementary', { name: 'Group list' });

	await groupList.getByRole('button', { name: 'Export' }).click();
	const dialog = page.getByRole('dialog', { name: 'Export' });
	const searchBox = dialog.getByRole('searchbox', { name: 'Search contacts' });
	await expect(searchBox).toHaveValue('bern');
	await expect(dialog.getByRole('checkbox', { name: 'Group' })).toBeChecked();
	await expect(dialog.getByRole('checkbox', { name: 'Label' })).not.toBeChecked();

	// CSV: only the group match ("Bernese Club / Thun").
	await dialog.getByRole('radio', { name: 'CSV (.csv)' }).check();
	const [csvDownload] = await Promise.all([
		page.waitForEvent('download'),
		dialog.getByRole('button', { name: 'Export CSV (.csv)' }).click()
	]);
	const csv = readFileSync((await csvDownload.path())!, 'utf8');
	expect(csv.split('\r\n').filter(Boolean)).toHaveLength(2); // header + 1 matching contact
	expect(csv).toContain('Bernese Club,Thun');
	for (const excluded of ['Family', 'Work', 'Ärzte']) expect(csv).not.toContain(excluded);
	await expect(dialog).toBeHidden();

	// Excel: search every field for "zurich" -> the two Zurich contacts.
	await groupList.getByRole('button', { name: 'Export' }).click();
	await expect(dialog).toBeVisible();
	await dialog.getByRole('button', { name: 'All fields' }).click();
	await searchBox.fill('zurich');
	await dialog.getByRole('radio', { name: 'Excel (.xlsx)' }).check();
	const [xlsxDownload] = await Promise.all([
		page.waitForEvent('download'),
		dialog.getByRole('button', { name: 'Export Excel (.xlsx)' }).click()
	]);
	const sheet = execFileSync('unzip', ['-p', (await xlsxDownload.path())!, 'xl/worksheets/sheet1.xml'], { encoding: 'utf8' });
	expect((sheet.match(/<row /g) ?? []).length).toBe(3); // header + 2 matching contacts
	for (const included of ['Family', '112 Emergency', '+1 555-0101', 'Zurich']) expect(sheet).toContain(included);
	for (const excluded of ['Bernese Club', 'Work', 'Basel']) expect(sheet).not.toContain(excluded);
	await expect(dialog).toBeHidden();

	// PDF: search every field for "thun" -> only one contact in the rendered document.
	await groupList.getByRole('button', { name: 'Export' }).click();
	await expect(dialog).toBeVisible();
	await dialog.getByRole('button', { name: 'All fields' }).click();
	await dialog.getByRole('searchbox', { name: 'Search contacts' }).fill('thun');
	await dialog.getByRole('radio', { name: 'PDF (.pdf)' }).check();
	const [pdfDownload] = await Promise.all([
		page.waitForEvent('download'),
		dialog.getByRole('button', { name: 'Export PDF (.pdf)' }).click()
	]);
	const pdf = readFileSync((await pdfDownload.path())!);
	expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
	const content = pdfContent(pdf);
	expect(content).toContain('(Thun) Tj');
	expect(content).toContain('(Bernese Club) Tj');
	expect(content).not.toContain('(Family) Tj');
	await expect(dialog).toBeHidden();
});

test('Settings has the language, appearance and theme menus', async ({ page }) => {
	setContacts();
	await page.goto('/');

	await page.getByRole('complementary', { name: 'Group list' }).getByRole('button', { name: 'Settings' }).click();
	const dialog = page.getByRole('dialog', { name: 'Settings' });
	await expect(dialog.getByRole('combobox', { name: 'Language' })).toHaveValue('en');
	await expect(dialog.getByRole('radiogroup', { name: 'Appearance' })).toBeVisible();
	await expect(dialog.getByRole('combobox', { name: 'Theme' })).toHaveValue('default');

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
