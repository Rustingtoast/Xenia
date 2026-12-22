import { error } from '@sveltejs/kit';
import {
	buildContactsWorkbook,
	contactsExportFilename,
	resolveTimeZone
} from '#lib/server/contact-export.js';
import { listAllContacts } from '#lib/server/contacts.js';
import { getDb } from '#lib/server/db.js';
import type { RequestHandler } from './$types';

// POST /contacts/export?tz=…: the signed-in user's whole phone book as an Excel file. Never another
// user's. POST (not GET) so another site can't force a download through a link or top-level navigation.
export const POST: RequestHandler = ({ url, locals }) => {
	if (!locals.user) error(401, 'Not signed in');
	const now = new Date();
	const timeZone = resolveTimeZone(url.searchParams.get('tz'));
	const contacts = listAllContacts(getDb(), locals.user.id);
	const workbook = buildContactsWorkbook(contacts, locals.locale, { now, timeZone });
	const filename = contactsExportFilename({ now, timeZone });
	return new Response(workbook as unknown as BodyInit, {
		headers: {
			'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			'content-disposition': `attachment; filename="${filename}"`,
			'content-length': String(workbook.byteLength),
			'cache-control': 'no-store'
		}
	});
};
