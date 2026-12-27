import { error } from '@sveltejs/kit';
import { reorderContacts } from '#lib/server/contacts.js';
import { getDb } from '#lib/server/db.js';
import type { RequestHandler } from './$types';

// POST /contacts/reorder — applies a drag-and-drop reorder. Body: { group, subgroup, ids } where ids are
// the contacts of one group + subgroup in their new order (positions 1..N are rewritten from it).
export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) error(401, 'Not signed in');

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

	reorderContacts(getDb(), locals.user.id, group, subgroup, ids as number[]);
	return Response.json({ ok: true });
};
