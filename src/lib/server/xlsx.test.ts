import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ExportFormat } from '../export.js';
import { Locale } from '../i18n/index.js';
import { buildContactsWorkbook, contactsExportFilename, resolveTimeZone } from './contact-export.js';
import { createXlsx } from './xlsx.js';

function unzip(file: string, entry: string): string {
	const result = Bun.spawnSync(['unzip', '-p', file, entry], { stdout: 'pipe', stderr: 'pipe' });
	if (result.exitCode !== 0) throw new Error(result.stderr.toString());
	return result.stdout.toString();
}

function workbookFile(bytes: Uint8Array): string {
	const dir = mkdtempSync(join(tmpdir(), 'xenia-xlsx-test-'));
	const file = join(dir, 'test.xlsx');
	writeFileSync(file, bytes);
	return file;
}

describe('createXlsx', () => {
	test('creates a valid zip workbook with headers, rows and XML escaping', () => {
		const file = workbookFile(
			createXlsx(
				{
					name: 'Phonebook',
					columns: [
						{ header: 'Name' },
						{ header: 'Notes', wrap: true }
					],
					rows: [
						['Alice <&> "A"', 'Line 1\r\nLine 2 \u0007\uFFFF\uD800😀'],
						['Bob', '']
					]
				},
				new Date('2026-12-22T12:00:00Z')
			)
		);
		try {
			expect(Bun.spawnSync(['unzip', '-t', file], { stdout: 'ignore', stderr: 'ignore' }).exitCode).toBe(0);
			const sheet = unzip(file, 'xl/worksheets/sheet1.xml');
			expect(sheet).toContain('<dimension ref="A1:B3"/>');
			expect(sheet).toContain('Alice &lt;&amp;&gt; &quot;A&quot;');
			expect(sheet).toContain('Line 1\nLine 2 😀');
			expect(sheet).not.toContain('\r');
			expect(sheet).not.toContain('\u0007');
			expect(sheet).not.toContain('\uFFFF');
			expect(sheet).not.toContain('\uD800');
			expect(sheet).toContain('s="1"'); // bold header
			expect(sheet).toContain('s="2"'); // wrapped notes
			expect(sheet).toContain('<c r="B3" s="2"/>');
			expect(unzip(file, 'xl/workbook.xml')).toContain('<sheet name="Phonebook"');
			expect(unzip(file, 'xl/styles.xml')).toContain('wrapText="1"');
		} finally {
			rmSync(dirname(file), { recursive: true, force: true });
		}
	});

	test('creates a workbook with only headers when there are no contacts', () => {
		const file = workbookFile(
			createXlsx({
				name: 'Empty',
				columns: [{ header: 'Phone number' }],
				rows: []
			})
		);
		try {
			expect(unzip(file, 'xl/worksheets/sheet1.xml')).toContain('<dimension ref="A1:A1"/>');
			expect(unzip(file, 'xl/worksheets/sheet1.xml')).toContain('Phone number');
		} finally {
			rmSync(dirname(file), { recursive: true, force: true });
		}
	});

	test('clamps the ZIP date field to the DOS range for far-future dates', () => {
		const file = workbookFile(
			createXlsx(
				{ name: 'Future', columns: [{ header: 'A' }], rows: [] },
				new Date('2200-01-01T00:00:00Z')
			)
		);
		try {
			expect(Bun.spawnSync(['unzip', '-t', file], { stdout: 'ignore', stderr: 'ignore' }).exitCode).toBe(0);
		} finally {
			rmSync(dirname(file), { recursive: true, force: true });
		}
	});

	test('clamps the ZIP date field to the DOS range for pre-1980 dates', () => {
		const file = workbookFile(
			createXlsx(
				{ name: 'Old', columns: [{ header: 'A' }], rows: [] },
				new Date('1900-01-01T00:00:00Z')
			)
		);
		try {
			expect(Bun.spawnSync(['unzip', '-t', file], { stdout: 'ignore', stderr: 'ignore' }).exitCode).toBe(0);
		} finally {
			rmSync(dirname(file), { recursive: true, force: true });
		}
	});

	test('names columns past Z with two letters', () => {
		const columns = Array.from({ length: 27 }, (_, index) => ({ header: `C${index}` }));
		const file = workbookFile(createXlsx({ name: 'Wide', columns, rows: [[]] }));
		try {
			expect(unzip(file, 'xl/worksheets/sheet1.xml')).toContain('<dimension ref="A1:AA2"/>');
		} finally {
			rmSync(dirname(file), { recursive: true, force: true });
		}
	});
});

describe('buildContactsWorkbook', () => {
	const contact = {
		id: 1,
		groupName: 'Family',
		subgroup: '',
		label: 'Zurich',
		phoneNumber: '+41 79 123 45 67',
		description: 'Mum\nCall evenings',
		fields: [],
		position: 1,
		createdAt: '2026-12-22T23:30:00.000Z',
		updatedAt: '2026-12-22T23:30:00.000Z'
	};
	const now = new Date('2026-12-22T23:30:00Z');

	test('uses all contact fields as columns, in the page language, with their values', () => {
		const file = workbookFile(buildContactsWorkbook([contact], Locale.English, { now, timeZone: 'UTC' }));
		try {
			const sheet = unzip(file, 'xl/worksheets/sheet1.xml');
			expect(sheet).toContain('Group');
			expect(sheet).toContain('Label');
			expect(sheet).toContain('Subgroup');
			expect(sheet).toContain('Phone number');
			expect(sheet).toContain('Description');
			expect(sheet).toContain('Fields');
			expect(sheet).toContain('Added');
			expect(sheet).toContain('+41 79 123 45 67');
			expect(sheet).toContain('Family');
			expect(sheet).toContain('Zurich');
			expect(sheet).toContain('Mum\nCall evenings');
			expect(sheet).toContain('December 22, 2026');
			expect(sheet).toContain('<row r="2">');
			expect(sheet).not.toContain('<row r="3">');
		} finally {
			rmSync(dirname(file), { recursive: true, force: true });
		}
	});

	test('formats the Added date in the browser timezone', () => {
		const file = workbookFile(
			buildContactsWorkbook([contact], Locale.English, { now, timeZone: 'Pacific/Kiritimati' })
		);
		try {
			const sheet = unzip(file, 'xl/worksheets/sheet1.xml');
			expect(sheet).toContain('December 23, 2026'); // UTC+14: 23:30 UTC is already the next day
		} finally {
			rmSync(dirname(file), { recursive: true, force: true });
		}
	});

	test('translates the headers in the selected language', () => {
		const file = workbookFile(buildContactsWorkbook([contact], Locale.German, { now, timeZone: 'UTC' }));
		try {
			const sheet = unzip(file, 'xl/worksheets/sheet1.xml');
			expect(sheet).toContain('Telefonnummer');
			expect(sheet).toContain('Gruppe');
			expect(sheet).toContain('Beschreibung');
			expect(sheet).not.toContain('Phone number');
		} finally {
			rmSync(dirname(file), { recursive: true, force: true });
		}
	});

	test('names the download file with the date in the browser timezone', () => {
		expect(contactsExportFilename(ExportFormat.Excel, { now, timeZone: 'UTC' })).toBe('xenia-phonebook-2026-12-22.xlsx');
		expect(contactsExportFilename(ExportFormat.Csv, { now, timeZone: 'UTC' })).toBe('xenia-phonebook-2026-12-22.csv');
		expect(contactsExportFilename(ExportFormat.Excel, { now, timeZone: 'Pacific/Kiritimati' })).toBe(
			'xenia-phonebook-2026-12-23.xlsx'
		);
	});

	test('accepts only valid IANA timezones', () => {
		expect(resolveTimeZone('Europe/Zurich')).toBe('Europe/Zurich');
		expect(resolveTimeZone('UTC')).toBe('UTC');
		expect(resolveTimeZone('Not/AZone')).toBeUndefined();
		expect(resolveTimeZone('')).toBeUndefined();
		expect(resolveTimeZone(null)).toBeUndefined();
		expect(resolveTimeZone('x'.repeat(101))).toBeUndefined(); // too long to be a zone
	});
});
