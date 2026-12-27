import { error } from '@sveltejs/kit';
import { reorderContacts } from '#lib/server/contacts.js';
import { getDb } from '#lib/server/db.js';
import type { RequestHandler } from './$types';

/** A sane ceiling on a single reorder (one subgroup shouldn't exceed this). */
const MAX_REORDER_IDS = 10_000;

// POST /contacts/reorder — applies a drag-and-drop reorder. Body: { group, subgroup, ids } where ids are
// the contacts of one group + subgroup in their new order (positions 1..N are rewritten from it).
export const POST: RequestHandler = async ({ request, url, locals }) => {
	if (!locals.user) error(401, 'Not signed in');

	// A cross-site script must not be able to reorder contacts: reject an Origin that isn't this server's.
	const origin = request.headers.get('origin');
	if (origin) {
		try {
			if (new URL(origin).origin !== url.origin) error(403, 'Cross-site request');
		} catch {
			error(403, 'Invalid origin');
		}
	}

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		error(400, 'Invalid JSON body');
	}
	const { group, subgroup, ids } = (body ?? {}) as { group?: unknown; subgroup?: unknown; ids?: unknown };
	if (
		typeof group !== 'string' ||
		typeof subgroup !== 'string' ||
		!Array.isArray(ids) ||
		ids.some((id) => !Number.isInteger(id))
	) {
		error(400, 'Invalid reorder payload');
	}
	if (ids.length > MAX_REORDER_IDS) error(400, 'Too many contacts to reorder');

	if (!reorderContacts(getDb(), locals.user.id, group, subgroup, ids as number[])) {
		error(400, 'Reorder does not match the subgroup');
	}
	return Response.json({ ok: true });
};
