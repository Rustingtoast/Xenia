import { error } from '@sveltejs/kit';
import { ExportFormat, isExportFormat } from '#lib/export.js';
import {
	buildContactsCsv,
	buildContactsWorkbook,
	contactsExportFilename,
	resolveTimeZone
} from '#lib/server/contact-export.js';
import { listAllContacts } from '#lib/server/contacts.js';
import { getDb } from '#lib/server/db.js';
import type { RequestHandler } from './$types';

const MIME_TYPES: Record<ExportFormat.Excel | ExportFormat.Csv, string> = {
	[ExportFormat.Excel]: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	[ExportFormat.Csv]: 'text/csv; charset=utf-8'
};

// POST /contacts/export?format=xlsx|csv&tz=…: the signed-in user's whole phone book as a file. Never
// another user's. POST (not GET) so another site can't force a download through a link or top-level navigation.
export const POST: RequestHandler = ({ url, locals }) => {
	if (!locals.user) error(401, 'Not signed in');
	const formatParam = url.searchParams.get('format') ?? ExportFormat.Excel;
	if (!isExportFormat(formatParam) || formatParam === ExportFormat.Pdf) error(400, 'Unknown export format');
	const format = formatParam as ExportFormat.Excel | ExportFormat.Csv;
	const now = new Date();
	const timeZone = resolveTimeZone(url.searchParams.get('tz'));
	const contacts = listAllContacts(getDb(), locals.user.id);
	const options = { now, timeZone };
	const file =
		format === ExportFormat.Csv
			? buildContactsCsv(contacts, locals.locale, options)
			: buildContactsWorkbook(contacts, locals.locale, options);
	const filename = contactsExportFilename(format, options);
	return new Response(file as unknown as BodyInit, {
		headers: {
			'content-type': MIME_TYPES[format],
			'content-disposition': `attachment; filename="${filename}"`,
			'content-length': String(file.byteLength),
			'cache-control': 'no-store'
		}
	});
};
