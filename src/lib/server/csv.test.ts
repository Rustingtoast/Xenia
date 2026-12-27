import { describe, expect, test } from 'bun:test';
import { ExportFormat, isExportFormat } from '../export.js';
import { Locale } from '../i18n/index.js';
import { buildContactsCsv, contactsExportFilename } from './contact-export.js';

const now = new Date('2026-12-22T23:30:00Z');
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

const contacts = [
	{
		id: 1,
		groupName: 'Family',
		subgroup: '',
		label: 'Zurich',
		phoneNumber: '+41 79 123 45 67',
		description: 'Mum, "call"\nEvenings',
		fields: [],
		position: 1,
		createdAt: '2026-12-22T23:30:00.000Z',
		updatedAt: '2026-12-22T23:30:00.000Z'
	},
	{
		id: 2,
		groupName: 'Ärzte',
		subgroup: '',
		label: 'Bern',
		phoneNumber: '555 0130',
		description: '',
		fields: [],
		position: 1,
		createdAt: '2026-12-22T10:00:00.000Z',
		updatedAt: '2026-12-22T10:00:00.000Z'
	}
];

describe('buildContactsCsv', () => {
	test('writes UTF-8 BOM, localized headers, CRLF rows and all contacts', () => {
		const bytes = buildContactsCsv(contacts, Locale.English, { now, timeZone: 'UTC' });
		expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
		const csv = decoder.decode(bytes);
		expect(csv.startsWith('\uFEFFGroup,Label,Subgroup,Phone number,Description,Fields\r\n')).toBe(true);
		expect(csv).toContain('Family,Zurich,,+41 79 123 45 67,"Mum, ""call""\nEvenings",\r\n');
		expect(csv).toContain('Ärzte,Bern,,555 0130,,\r\n');
		expect(csv.endsWith('\r\n')).toBe(true);
		expect(csv.split('\r\n').filter(Boolean)).toHaveLength(3); // header + 2 contacts
	});

	test('quotes fields with edge whitespace and keeps plain values unquoted', () => {
		const bytes = buildContactsCsv(
			[
				{
					...contacts[0],
					groupName: ' padded ',
					label: 'Bern, CH',
					description: 'plain'
				}
			],
			Locale.English,
			{ now, timeZone: 'UTC' }
		);
		const csv = decoder.decode(bytes);
		expect(csv).toContain('" padded ","Bern, CH",,+41 79 123 45 67,plain,');
	});

	test('translates headers in the page language', () => {
		const csv = decoder.decode(buildContactsCsv(contacts, Locale.German, { now, timeZone: 'Pacific/Kiritimati' }));
		expect(csv.startsWith('\uFEFFGruppe,Label,Untergruppe,Telefonnummer,Beschreibung,Felder\r\n')).toBe(true);
	});

	test('exports only the header row when there are no contacts', () => {
		const csv = decoder.decode(buildContactsCsv([], Locale.English, { now, timeZone: 'UTC' }));
		expect(csv).toBe('\uFEFFGroup,Label,Subgroup,Phone number,Description,Fields\r\n');
	});

	test('exports only the contacts passed in (a filtered subset)', () => {
		const csv = decoder.decode(buildContactsCsv([contacts[1]], Locale.English, { now, timeZone: 'UTC' }));
		expect(csv.split('\r\n').filter(Boolean)).toHaveLength(2); // header + 1 contact
		expect(csv).toContain('Ärzte,Bern,,555 0130,,\r\n');
		expect(csv).not.toContain('Family');
		expect(csv).not.toContain('Zurich');
	});

	test('exports custom fields joined by line breaks, quoting the cell', () => {
		const bytes = buildContactsCsv(
			[
				{
					...contacts[0],
					fields: [
						{ name: 'Email', value: 'a@b.c' },
						{ name: 'Note', value: 'has,comma' }
					]
				}
			],
			Locale.English,
			{ now, timeZone: 'UTC' }
		);
		const csv = decoder.decode(bytes);
		expect(csv).toContain('"Email: a@b.c\nNote: has,comma"');
	});

	test('names the CSV file with the date and extension', () => {
		expect(contactsExportFilename(ExportFormat.Csv, { now, timeZone: 'UTC' })).toBe(
			'xenia-phonebook-2026-12-22.csv'
		);
	});
});

describe('isExportFormat', () => {
	test('recognizes only known export formats', () => {
		expect(isExportFormat('csv')).toBe(true);
		expect(isExportFormat('xlsx')).toBe(true);
		expect(isExportFormat('pdf')).toBe(true);
		expect(isExportFormat('exe')).toBe(false);
		expect(isExportFormat(null)).toBe(false);
	});
});
