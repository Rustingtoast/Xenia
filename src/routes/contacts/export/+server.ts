import { error } from '@sveltejs/kit';
import { normalizeSearch, normalizeSearchFields } from '#lib/contacts.js';
import { ExportFormat, isExportFormat } from '#lib/export.js';
import {
	buildContactsCsv,
	buildContactsPdf,
	buildContactsWorkbook,
	contactsExportFilename,
	resolveTimeZone
} from '#lib/server/contact-export.js';
import { listContacts } from '#lib/server/contacts.js';
import { getDb } from '#lib/server/db.js';
import type { RequestHandler } from './$types';

const MIME_TYPES: Record<ExportFormat, string> = {
	[ExportFormat.Excel]: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	[ExportFormat.Csv]: 'text/csv; charset=utf-8',
	[ExportFormat.Pdf]: 'application/pdf'
};

// POST /contacts/export?format=xlsx|csv|pdf&tz=…&q=…&f=…: the signed-in user's contacts as a file, or
// those matching the search query `q` in the fields `f` (same as the list page). Never another user's.
// POST (not GET) so another site can't force a download through a link or top-level navigation.
export const POST: RequestHandler = ({ url, locals }) => {
	if (!locals.user) error(401, 'Not signed in');
	const formatParam = url.searchParams.get('format') ?? ExportFormat.Excel;
	if (!isExportFormat(formatParam)) error(400, 'Unknown export format');
	const format = formatParam;
	const now = new Date();
	const timeZone = resolveTimeZone(url.searchParams.get('tz'));
	const search = normalizeSearch(url.searchParams.get('q') ?? '');
	const searchFields = normalizeSearchFields(url.searchParams.get('f'));
	const contacts = listContacts(getDb(), locals.user.id, search, searchFields);
	const options = { now, timeZone };
	const file =
		format === ExportFormat.Csv
			? buildContactsCsv(contacts, locals.locale, options)
			: format === ExportFormat.Pdf
				? buildContactsPdf(contacts, locals.locale, options)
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
