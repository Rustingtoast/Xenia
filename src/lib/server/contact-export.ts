// Export a user's phone book as Excel (.xlsx) or CSV. Columns come from ContactField, so a new
// contact field automatically appears in exports (header translated, value formatted like the
// details dialog). "Added" (the date a contact was added) is shown in the details dialog but left out
// of exports: it's bookkeeping, not phone-book data.
import { CONTACT_FIELD_LABELS, ContactField, contactFieldText } from '../contact-fields.js';
import type { Contact } from '../contacts.js';
import { ExportFormat } from '../export.js';
import { translate, type Locale } from '../i18n/index.js';
import { MESSAGES } from './messages.js';
import { createPdf } from './pdf.js';
import { createXlsx, type XlsxColumn } from './xlsx.js';

/** The contact fields exported as columns, in order (everything except the "Added" date). */
const EXPORT_FIELDS = Object.values(ContactField).filter((field) => field !== ContactField.Added);

const COLUMN_WIDTHS: Record<ContactField, number> = {
	[ContactField.Group]: 20,
	[ContactField.Label]: 20,
	[ContactField.Subgroup]: 20,
	[ContactField.PhoneNumber]: 22,
	[ContactField.Description]: 50,
	[ContactField.Fields]: 40,
	[ContactField.Added]: 20
};

const WRAPPED_FIELDS = new Set<ContactField>([ContactField.Description, ContactField.Fields]);
const PDF_COLUMN_WEIGHTS: Record<ContactField, number> = {
	[ContactField.Group]: 0.12,
	[ContactField.Label]: 0.13,
	[ContactField.Subgroup]: 0.12,
	[ContactField.PhoneNumber]: 0.13,
	[ContactField.Description]: 0.24,
	[ContactField.Fields]: 0.11,
	[ContactField.Added]: 0.15
};
const CSV_BOM = '\uFEFF';

export type ContactExportOptions = {
	now?: Date;
	/** The browser's IANA timezone, so dates in the file match what the user sees in the app. */
	timeZone?: string;
};

/** A valid IANA timezone name from a query parameter, or undefined when missing/invalid. */
export function resolveTimeZone(value: string | null | undefined): string | undefined {
	if (!value || value.length > 100) return undefined;
	try {
		new Intl.DateTimeFormat('en', { timeZone: value }).format();
		return value;
	} catch {
		return undefined;
	}
}

/** YYYY-MM-DD in the user's timezone (or the server's, when none was sent). */
function dateStamp(now: Date, timeZone?: string): string {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit'
	}).formatToParts(now);
	const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
	return `${part('year')}-${part('month')}-${part('day')}`;
}

export function contactsExportFilename(format: ExportFormat, options: ContactExportOptions = {}): string {
	const now = options.now ?? new Date();
	return `xenia-phonebook-${dateStamp(now, options.timeZone)}.${format}`;
}

/** The shared table behind Excel and CSV: one column per exported field, header row plus one row per contact. */
function buildContactTable(contacts: Contact[], locale: Locale, options: ContactExportOptions) {
	const fields = EXPORT_FIELDS;
	const headers = fields.map((field) => translate(MESSAGES[locale], locale, CONTACT_FIELD_LABELS[field]));
	const rows = contacts.map((contact) =>
		fields.map((field) => contactFieldText(contact, field, locale, options.timeZone))
	);
	return { fields, headers, rows };
}

export function buildContactsWorkbook(
	contacts: Contact[],
	locale: Locale,
	options: ContactExportOptions = {}
): Uint8Array {
	const now = options.now ?? new Date();
	const { fields, headers, rows } = buildContactTable(contacts, locale, options);
	const columns: XlsxColumn[] = fields.map((field, index) => ({
		header: headers[index],
		width: COLUMN_WIDTHS[field],
		wrap: WRAPPED_FIELDS.has(field)
	}));
	return createXlsx({ name: 'Phonebook', columns, rows }, now);
}

function csvCell(value: string): string {
	// RFC 4180: quote when the value has a comma, quote or line break (or edge whitespace) and double quotes.
	if (/[",\r\n]/.test(value) || /^\s|\s$/.test(value)) {
		return `"${value.replace(/"/g, '""')}"`;
	}
	return value;
}

/** The phone book as a printable A4 landscape PDF table, using the same columns as the other exports. */
export function buildContactsPdf(
	contacts: Contact[],
	locale: Locale,
	options: ContactExportOptions = {}
): Uint8Array {
	const { fields, headers, rows } = buildContactTable(contacts, locale, options);
	const title = `Xenia — ${translate(MESSAGES[locale], locale, 'phonebook.title')}`;
	return createPdf({
		title,
		columns: fields.map((field, index) => ({ header: headers[index], weight: PDF_COLUMN_WEIGHTS[field] })),
		rows
	});
}

/** The phone book as UTF-8 CSV (with BOM for Excel, CRLF rows), using the same columns as the XLSX export. */
export function buildContactsCsv(
	contacts: Contact[],
	locale: Locale,
	options: ContactExportOptions = {}
): Uint8Array {
	const { headers, rows } = buildContactTable(contacts, locale, options);
	const lines = [headers, ...rows].map((row) => row.map(csvCell).join(','));
	return new TextEncoder().encode(`${CSV_BOM}${lines.join('\r\n')}\r\n`);
}
