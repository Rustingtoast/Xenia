import { describe, expect, test } from 'bun:test';
import { inflateSync } from 'node:zlib';
import { ExportFormat } from '../export.js';
import { Locale } from '../i18n/index.js';
import { buildContactsPdf, contactsExportFilename } from './contact-export.js';
import { createPdf } from './pdf.js';

/** Decompresses every FlateDecode content stream in the generated PDF and returns them as text. */
function contentStreams(pdf: Uint8Array): string[] {
	const buffer = Buffer.from(pdf);
	const marker = Buffer.from('stream\n');
	const endMarker = Buffer.from('\nendstream');
	const streams: string[] = [];
	let position = 0;
	for (;;) {
		const start = buffer.indexOf(marker, position);
		if (start < 0) return streams;
		const dataStart = start + marker.length;
		const end = buffer.indexOf(endMarker, dataStart);
		if (end < 0) throw new Error('unterminated PDF stream');
		streams.push(inflateSync(buffer.subarray(dataStart, end)).toString('latin1'));
		position = end + endMarker.length;
	}
}

const now = new Date('2026-12-22T23:30:00Z');

describe('createPdf', () => {
	test('creates a valid PDF with title, styled table, escaped text and WinAnsi characters', () => {
		const pdf = createPdf({
			title: 'Phonebook',
			columns: [
				{ header: 'Name', weight: 1 },
				{ header: 'Notes', weight: 2 }
			],
			rows: [
				['Alice (A) \\ B', 'Line one\nLine two with emoji 😀'],
				['Ärzte', 'plain']
			]
		});
		const raw = Buffer.from(pdf).toString('latin1');
		expect(raw.startsWith('%PDF-1.4')).toBe(true);
		expect(raw).toContain('/Type /Catalog');
		expect(raw).toContain('/Type /Pages');
		expect(raw).toContain('startxref');
		expect(raw.endsWith('%%EOF\n')).toBe(true);
		expect(raw).toMatch(/\/BaseFont \/Helvetica\b/);
		expect(raw).toMatch(/\/BaseFont \/Helvetica-Bold\b/);
		expect(raw).toContain('/Encoding /WinAnsiEncoding');

		const streams = contentStreams(pdf);
		expect(streams).toHaveLength(1);
		const content = streams[0];
		expect(content).toContain('(Phonebook) Tj');
		expect(content).toContain('(Name) Tj');
		expect(content).toContain('(Alice \\(A\\) \\\\ B) Tj');
		expect(content).toContain('Line one');
		expect(content).toContain('Line two with emoji ?'); // unsupported glyph becomes ?
		expect(content).toContain('(\\304rzte) Tj'); // WinAnsi Ä as octal escape
		expect(content).toContain('(1 / 1) Tj');
		expect(content).toContain(' re f'); // filled header / zebra rows
		expect(content).toContain(' l S'); // borders / grid lines
	});

	test('starts a new page with repeated headers when rows do not fit, and numbers pages', () => {
		const rows = Array.from({ length: 160 }, (_, index) => [
			`Person ${index}`,
			`A longer description for person number ${index} that should wrap onto more than one line in the second column.`
		]);
		const pdf = createPdf({
			title: 'Many contacts',
			columns: [
				{ header: 'Name', weight: 1 },
				{ header: 'Description', weight: 2 }
			],
			rows
		});
		const raw = Buffer.from(pdf).toString('latin1');
		const pageCount = (raw.match(/\/Type \/Page /g) ?? []).length;
		const streams = contentStreams(pdf);
		expect(pageCount).toBeGreaterThan(1);
		expect(streams).toHaveLength(pageCount);
		for (const [index, content] of streams.entries()) {
			expect(content).toContain('(Name) Tj'); // header repeated on every page
			expect(content).toContain(`(${index + 1} / ${pageCount}) Tj`);
		}
		const all = streams.join('\n');
		expect(all).toContain('(Person 0) Tj');
		expect(all).toContain('(Person 159) Tj');
	});

	test('creates one page with header only for no rows', () => {
		const pdf = createPdf({ title: 'Empty', columns: [{ header: 'Phone number', weight: 1 }], rows: [] });
		const streams = contentStreams(pdf);
		expect(streams).toHaveLength(1);
		expect(streams[0]).toContain('(Phone number) Tj');
		expect(streams[0]).toContain('(1 / 1) Tj');
	});

	test('can omit the page-number footer', () => {
		const pdf = createPdf(
			{ title: 'No footer', columns: [{ header: 'Name', weight: 1 }], rows: [['Alice']] },
			{ footer: false }
		);
		const content = contentStreams(pdf).join('\n');
		expect(content).toContain('(Alice) Tj');
		expect(content).not.toContain('(1 / 1) Tj');
	});

	test('writes Windows-1252 characters as octal escapes', () => {
		const pdf = createPdf({
			title: 'Euro',
			columns: [{ header: 'Price', weight: 1 }],
			rows: [['€100 — dash']]
		});
		const content = contentStreams(pdf)[0];
		expect(content).toContain('(\\200100 \\227 dash) Tj'); // € = 0x80, — = 0x97
	});
});

describe('buildContactsPdf', () => {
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

	test('uses all contact fields and localized headers', () => {
		const pdf = buildContactsPdf([contact], Locale.English, { now, timeZone: 'Pacific/Kiritimati' });
		const content = contentStreams(pdf).join('\n');
		for (const header of ['Group', 'Label', 'Subgroup', 'Phone number', 'Description', 'Fields']) {
			expect(content).toContain(`(${header}) Tj`);
		}
		expect(content).toContain('(+41 79 123 45 67) Tj');
		expect(content).toContain('(Family) Tj');
		expect(content).toContain('(Zurich) Tj');
		expect(content).toContain('(Mum) Tj');
		expect(content).toContain('(Call evenings) Tj');
		expect(content).toContain('(Xenia \\227 Phonebook) Tj');
	});

	test('exports only the contacts passed in (a filtered subset)', () => {
		const other = { ...contact, id: 2, groupName: 'Work', label: 'Bern', phoneNumber: '555 0130' };
		const pdf = buildContactsPdf([other], Locale.English, { now, timeZone: 'UTC' });
		const content = contentStreams(pdf).join('\n');
		expect(content).toContain('(Work) Tj');
		expect(content).toContain('(Bern) Tj');
		expect(content).not.toContain('(Family) Tj');
		expect(content).not.toContain('(Zurich) Tj');
	});

	test('translates headers in the selected language and names the PDF file', () => {
		const pdf = buildContactsPdf([contact], Locale.German, { now, timeZone: 'UTC' });
		const content = contentStreams(pdf).join('\n');
		expect(content).toContain('(Telefonnummer) Tj');
		expect(content).toContain('(Gruppe) Tj');
		expect(content).toContain('(Beschreibung) Tj');
		expect(content).not.toContain('(Phone number) Tj');
		expect(contactsExportFilename(ExportFormat.Pdf, { now, timeZone: 'UTC' })).toBe('xenia-phonebook-2026-12-22.pdf');
	});
});
