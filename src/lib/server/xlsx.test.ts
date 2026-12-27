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
			expect(sheet).toContain('s="1"'); // styled header
			expect(sheet).toContain('s="2"'); // wrapped notes
			expect(sheet).toContain('s="3"'); // top-aligned single-line values
			expect(sheet).toContain('<c r="A2" t="inlineStr" s="3">');
			expect(sheet).toContain('<c r="B3" s="2"/>');
			expect(sheet).toContain('<row r="1" ht="20" customHeight="1">');
			expect(sheet).toContain('<col min="1" max="1" width="20" customWidth="1"/>');
			expect(unzip(file, 'xl/workbook.xml')).toContain('<sheet name="Phonebook"');
			const styles = unzip(file, 'xl/styles.xml');
			expect(styles).toContain('wrapText="1"');
			expect(styles).toContain('vertical="top"');
			expect(styles).toContain('vertical="center"');
			expect(styles).toContain('FFF2F2F2'); // header fill
			expect(styles).toContain('bottom style="thin"'); // header underline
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

	test('clamps column widths to the range Excel accepts', () => {
		const file = workbookFile(
			createXlsx({
				name: 'Widths',
				columns: [
					{ header: 'Narrow', width: 0 },
					{ header: 'Wide', width: 500 }
				],
				rows: []
			})
		);
		try {
			const sheet = unzip(file, 'xl/worksheets/sheet1.xml');
			expect(sheet).toContain('<col min="1" max="1" width="1" customWidth="1"/>');
			expect(sheet).toContain('<col min="2" max="2" width="255" customWidth="1"/>');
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
			expect(sheet).toContain('+41 79 123 45 67');
			expect(sheet).toContain('Family');
			expect(sheet).toContain('Zurich');
			expect(sheet).toContain('Mum\nCall evenings');
			expect(sheet).toContain('<row r="2">');
			expect(sheet).not.toContain('<row r="3">');
		} finally {
			rmSync(dirname(file), { recursive: true, force: true });
		}
	});

	test('sets sensible column widths, a bold header and wrapped long-text columns', () => {
		const file = workbookFile(buildContactsWorkbook([contact], Locale.English, { now, timeZone: 'UTC' }));
		try {
			const sheet = unzip(file, 'xl/worksheets/sheet1.xml');
			expect(sheet).toContain('<c r="A1" t="inlineStr" s="1">');
			expect(sheet).toContain('<row r="1" ht="20" customHeight="1">');
			expect(sheet).toContain(
				'<cols>' +
					'<col min="1" max="1" width="16" customWidth="1"/>' +
					'<col min="2" max="2" width="16" customWidth="1"/>' +
					'<col min="3" max="3" width="14" customWidth="1"/>' +
					'<col min="4" max="4" width="20" customWidth="1"/>' +
					'<col min="5" max="5" width="50" customWidth="1"/>' +
					'<col min="6" max="6" width="40" customWidth="1"/>' +
					'</cols>'
			);
			// Description and Fields wrap; the other columns are top-aligned single lines.
			expect(sheet).toContain('<c r="E2" t="inlineStr" s="2">');
			expect(sheet).toContain('<c r="F2" s="2"/>');
			expect(sheet).toContain('<c r="A2" t="inlineStr" s="3">');
		} finally {
			rmSync(dirname(file), { recursive: true, force: true });
		}
	});

	test('widens short columns for long values up to a maximum', () => {
		const longContact = { ...contact, groupName: 'G'.repeat(40), label: 'L'.repeat(40) };
		const file = workbookFile(buildContactsWorkbook([longContact], Locale.English, { now, timeZone: 'UTC' }));
		try {
			const sheet = unzip(file, 'xl/worksheets/sheet1.xml');
			expect(sheet).toContain('<col min="1" max="1" width="30" customWidth="1"/>');
			expect(sheet).toContain('<col min="2" max="2" width="30" customWidth="1"/>');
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

	test('exports only the contacts passed in (a filtered subset)', () => {
		const other = { ...contact, id: 2, groupName: 'Work', label: 'Bern', phoneNumber: '555 0130' };
		const file = workbookFile(buildContactsWorkbook([other], Locale.English, { now, timeZone: 'UTC' }));
		try {
			const sheet = unzip(file, 'xl/worksheets/sheet1.xml');
			expect((sheet.match(/<row /g) ?? []).length).toBe(2); // header + 1 contact
			expect(sheet).toContain('Work');
			expect(sheet).toContain('Bern');
			expect(sheet).not.toContain('Family');
			expect(sheet).not.toContain('Zurich');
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
