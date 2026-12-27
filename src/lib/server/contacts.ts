import type { Database } from 'bun:sqlite';
import {
	ALL_SEARCH_FIELDS,
	PHONE_FORMAT,
	PHONE_SEPARATORS,
	SECTION_CHUNK_SIZE,
	SPACE_LIKE,
	compactPhoneSearch,
	normalizeSearch,
	normalizeSearchFields,
	type Contact,
	type CustomField,
	type GroupCount,
	type SearchField
} from '../contacts.js';
import { message, type Translatable } from '../i18n/index.js';

/** What a user enters for a contact. */
export type ContactInput = {
	groupName: string;
	/** Optional level below the group; empty when not set. */
	subgroup?: string;
	label: string;
	phoneNumber: string;
	description?: string;
	fields?: CustomField[];
};

/** A validated, normalized contact. */
export type ContactValues = {
	groupName: string;
	subgroup: string;
	label: string;
	phoneNumber: string;
	description: string;
	fields: CustomField[];
};

/** Longest allowed description (characters). */
export const DESCRIPTION_MAX_LENGTH = 1000;
/** Fewest digits a phone number needs. */
export const PHONE_MIN_DIGITS = 3;
/** Longest allowed custom field name / value (characters). */
export const FIELD_NAME_MAX_LENGTH = 100;
export const FIELD_VALUE_MAX_LENGTH = 500;

/** Field → error messages (shown in the reader's language by the form). Empty when valid. */
export type ValidationErrors = Partial<Record<keyof ContactInput, Translatable[]>>;

export class ContactValidationError extends Error {
	constructor(readonly errors: ValidationErrors) {
		super(`Invalid contact: ${JSON.stringify(errors)}`);
	}
}

/** A contact's place in its group's list order: [subgroup, position, id]. Chunks continue after one. */
export type ListPosition = [string, number, number];

/** A contact row straight from the table, before its custom fields are attached. */
type ContactRow = Omit<Contact, 'fields'>;

const SELECT_CONTACT = `
	SELECT id, group_name AS groupName, subgroup, label, phone_number AS phoneNumber, description,
	       position, created_at AS createdAt, updated_at AS updatedAt
	FROM contacts`;

// Order within a group. group_name and subgroup are compared with `group_name = ?` / `subgroup = ?`;
// with `group_name = ?` this is exactly the contacts_group_order index (+ the row id).
const GROUP_ORDER = 'ORDER BY subgroup, position, id';
const AFTER_POSITION = '(subgroup, position, id) > (?, ?, ?)';

/** A character as an SQL expression, e.g. char(10) for a line break: nothing to quote or escape. */
const sqlChar = (char: string) => `char(${char.charCodeAt(0)})`;

// The description as the list shows it on one line: every run of spaces, tabs and line breaks is one space.
// Descriptions are stored as typed, but a search must be able to span a line break ("doctor. open").
const DESCRIPTION_ONE_LINE = (() => {
	// 1. Tabs and line breaks become spaces.
	const spaced = SPACE_LIKE.reduce((sql, char) => `REPLACE(${sql}, ${sqlChar(char)}, ' ')`, 'description');
	// 2. Runs of spaces become one space: every space becomes "<>", every "><" (two spaces in a row) is
	//    dropped, and what is left of "<>" becomes a space again. Two of the characters replaced in step 1
	//    serve as "<" and ">": after it the text has none of its own.
	const [open, close] = SPACE_LIKE.map(sqlChar);
	return `REPLACE(REPLACE(REPLACE(${spaced}, ' ', ${open} || ${close}), ${close} || ${open}, ''), ${open} || ${close}, ' ')`;
})();
// Search: the SQL expression for each selectable field. LIKE ignores A–Z case, like NOCASE.
const SEARCH_FIELD_SQL: Record<SearchField, string> = {
	group: 'group_name',
	label: 'label',
	phone: 'phone_number',
	subgroup: 'subgroup',
	description: DESCRIPTION_ONE_LINE
};
// The phone number without its separators, so "5550101" finds "+1 555-0101" (see compactPhoneSearch).
const PHONE_COMPACT = PHONE_SEPARATORS.reduce((sql, char) => `REPLACE(${sql}, ${sqlChar(char)}, '')`, 'phone_number');

/** LIKE pattern for "contains", with %, _ and \ in the search taken literally. */
function containsPattern(search: string): string {
	return `%${search.replace(/[\\%_]/g, '\\$&')}%`;
}

/**
 * "This contact matches the search" as an SQL condition; null without a search. The one definition behind
 * every list query, so counts, chunks and "remaining" always agree. Only the selected `fields` are searched;
 * the compact phone match is added only when phone numbers are included.
 */
function searchCondition(
	search: string,
	fields: readonly SearchField[] = ALL_SEARCH_FIELDS
): { sql: string; params: string[] } | null {
	const text = normalizeSearch(search);
	if (!text) return null;
	const selected = normalizeSearchFields(fields);
	const matches = selected.map((field) => `${SEARCH_FIELD_SQL[field]} LIKE ? ESCAPE '\\'`);
	const params = selected.map(() => containsPattern(text));
	if (selected.includes('phone')) {
		const compact = compactPhoneSearch(text);
		if (compact) {
			matches.push(`${PHONE_COMPACT} LIKE ?`);
			params.push(`%${compact}%`); // digits and "+" only: nothing to escape
		}
	}
	return { sql: `(${matches.join(' OR ')})`, params };
}

/**
 * The WHERE clause of the chunk queries: one group, optionally only contacts after a list position and/or
 * matching a search in the selected fields.
 */
function listFilter(filter: {
	userId: number;
	groupName: string;
	after?: ListPosition;
	search?: string;
	searchFields?: readonly SearchField[];
}): {
	where: string;
	params: (string | number)[];
} {
	const conditions = ['user_id = ?', 'group_name = ?'];
	const params: (string | number)[] = [filter.userId, filter.groupName];
	if (filter.after) {
		conditions.push(AFTER_POSITION);
		params.push(...filter.after);
	}
	const matching = searchCondition(filter.search ?? '', filter.searchFields);
	if (matching) {
		conditions.push(matching.sql);
		params.push(...matching.params);
	}
	return { where: `WHERE ${conditions.join(' AND ')}`, params };
}

/** Trims and collapses repeated spaces: "  New   York " → "New York". */
export function normalize(value: string): string {
	return value.trim().replace(/ {2,}/g, ' ');
}

/** Custom fields, trimmed and with unnamed (empty-name) fields dropped. */
function normalizeFields(input: CustomField[]): CustomField[] {
	const fields: CustomField[] = [];
	for (const field of input) {
		const name = normalize(field.name ?? '');
		if (name === '') continue;
		fields.push({ name, value: (field.value ?? '').trim() });
	}
	return fields;
}

/** Normalizes the input and checks it. Returns the clean values and any errors. */
export function validateContact(input: ContactInput): { values: ContactValues; errors: ValidationErrors } {
	const values: ContactValues = {
		groupName: normalize(input.groupName ?? ''),
		subgroup: normalize(input.subgroup ?? ''),
		label: normalize(input.label ?? ''),
		phoneNumber: normalize(input.phoneNumber ?? ''),
		// Only trimmed: line breaks and spacing inside are the user's.
		description: (input.description ?? '').trim(),
		fields: normalizeFields(input.fields ?? [])
	};
	const errors: ValidationErrors = {};
	const add = (field: keyof ContactInput, error: Translatable) => (errors[field] ??= []).push(error);

	for (const field of ['groupName', 'label'] as const) {
		if (!values[field]) add(field, message('validation.blank'));
		else if (values[field].length > 100) add(field, message('validation.tooLong', { max: 100 }));
	}
	if (values.subgroup.length > 100) add('subgroup', message('validation.tooLong', { max: 100 }));

	const phone = values.phoneNumber;
	if (!phone) add('phoneNumber', message('validation.blank'));
	else {
		if (phone.length > 30) add('phoneNumber', message('validation.tooLong', { max: 30 }));
		if (!PHONE_FORMAT.test(phone)) add('phoneNumber', message('validation.phoneCharacters'));
		if ((phone.match(/[0-9]/g) ?? []).length < PHONE_MIN_DIGITS) {
			add('phoneNumber', message('validation.phoneDigits', { min: PHONE_MIN_DIGITS }));
		}
	}
	if (values.description.length > DESCRIPTION_MAX_LENGTH) {
		add('description', message('validation.tooLong', { max: DESCRIPTION_MAX_LENGTH }));
	}
	for (const field of values.fields) {
		if (field.name.length > FIELD_NAME_MAX_LENGTH) {
			add('fields', message('validation.tooLong', { max: FIELD_NAME_MAX_LENGTH }));
			break;
		}
		if (field.value.length > FIELD_VALUE_MAX_LENGTH) {
			add('fields', message('validation.tooLong', { max: FIELD_VALUE_MAX_LENGTH }));
			break;
		}
	}
	return { values, errors };
}

/** Attaches each contact's custom fields (one query for the whole batch). */
function attachFields(db: Database, contacts: ContactRow[]): Contact[] {
	if (contacts.length === 0) return [];
	const placeholders = contacts.map(() => '?').join(',');
	const rows = db
		.query<{ contactId: number; name: string; value: string }, number[]>(
			`SELECT contact_id AS contactId, name, value FROM contact_fields WHERE contact_id IN (${placeholders}) ORDER BY contact_id, position, id`
		)
		.all(...contacts.map((contact) => contact.id));
	const byContact = new Map<number, CustomField[]>();
	for (const row of rows) {
		const list = byContact.get(row.contactId) ?? [];
		list.push({ name: row.name, value: row.value });
		byContact.set(row.contactId, list);
	}
	return contacts.map((contact) => ({ ...contact, fields: byContact.get(contact.id) ?? [] }));
}

/** Replaces a contact's custom fields (deletes the old ones first). */
function saveFields(db: Database, contactId: number, fields: CustomField[]): void {
	db.run('DELETE FROM contact_fields WHERE contact_id = ?', [contactId]);
	fields.forEach((field, index) => {
		db.run('INSERT INTO contact_fields (contact_id, name, value, position) VALUES (?, ?, ?, ?)', [
			contactId,
			field.name,
			field.value,
			index
		]);
	});
}

/** The next position (end) within a group + subgroup: one after the highest position there. */
function nextPosition(db: Database, userId: number, groupName: string, subgroup: string): number {
	const row = db
		.query<{ n: number | null }, [number, string, string]>(
			'SELECT MAX(position) AS n FROM contacts WHERE user_id = ? AND group_name = ? AND subgroup = ?'
		)
		.get(userId, groupName, subgroup)!;
	return (row.n ?? 0) + 1;
}

/**
 * Creates a contact for `userId`. Throws ContactValidationError if the input is invalid.
 * `id` and `createdAt` are only for restoring a deleted contact (undo).
 */
export function createContact(
	db: Database,
	userId: number,
	input: ContactInput,
	restore: { id?: number; createdAt?: string; position?: number } = {}
): Contact {
	const { values, errors } = validateContact(input);
	if (Object.keys(errors).length > 0) throw new ContactValidationError(errors);

	const now = new Date().toISOString();
	const position = restore.position ?? nextPosition(db, userId, values.groupName, values.subgroup);
	// The row and its custom fields are written together, so a crash can't leave one without the other.
	const id = db.transaction(() => {
		const row = db
			.query<{ id: number }, (string | number | null)[]>(
				`INSERT INTO contacts (id, user_id, group_name, subgroup, label, phone_number, description, position, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
			)
			.get(
				restore.id ?? null,
				userId,
				values.groupName,
				values.subgroup,
				values.label,
				values.phoneNumber,
				values.description,
				position,
				restore.createdAt ?? now,
				now
			)!;
		saveFields(db, row.id, values.fields);
		return row.id;
	})();
	return findContact(db, userId, id)!;
}

export function findContact(db: Database, userId: number, id: number): Contact | null {
	const row = db.query<ContactRow, [number, number]>(`${SELECT_CONTACT} WHERE id = ? AND user_id = ?`).get(id, userId);
	return row ? attachFields(db, [row])[0] : null;
}

/**
 * Updates a contact's fields, keeping its id and creation time. Returns the updated contact, or
 * null if it didn't exist. Throws ContactValidationError if the input is invalid.
 */
export function updateContact(db: Database, userId: number, id: number, input: ContactInput): Contact | null {
	const { values, errors } = validateContact(input);
	if (Object.keys(errors).length > 0) throw new ContactValidationError(errors);

	const existing = db
		.query<{ group_name: string; subgroup: string }, [number, number]>(
			'SELECT group_name, subgroup FROM contacts WHERE id = ? AND user_id = ?'
		)
		.get(id, userId);
	if (!existing) return null;

	// Moving to another group/subgroup puts the contact at the end of its new place.
	const moved = existing.group_name !== values.groupName || existing.subgroup !== values.subgroup;
	const now = new Date().toISOString();
	const position = moved
		? nextPosition(db, userId, values.groupName, values.subgroup)
		: db.query<{ position: number }, [number, number]>('SELECT position FROM contacts WHERE id = ? AND user_id = ?').get(id, userId)!.position;

	// The row and its custom fields are written together, so a crash can't leave one without the other.
	const result = db.transaction((): number | null => {
		const updated = db
			.query<{ id: number }, (string | number)[]>(
				`UPDATE contacts SET group_name = ?, subgroup = ?, label = ?, phone_number = ?, description = ?, position = ?, updated_at = ?
				 WHERE id = ? AND user_id = ? RETURNING id`
			)
			.get(values.groupName, values.subgroup, values.label, values.phoneNumber, values.description, position, now, id, userId);
		if (!updated) return null;
		saveFields(db, updated.id, values.fields);
		return updated.id;
	})();
	if (result === null) return null;
	return findContact(db, userId, result);
}

/** Deletes a contact (and its custom fields). Returns it, or null if it didn't exist. */
export function deleteContact(db: Database, userId: number, id: number): Contact | null {
	const contact = findContact(db, userId, id);
	if (!contact) return null;
	db.run('DELETE FROM contacts WHERE id = ? AND user_id = ?', [id, userId]);
	return contact;
}

/**
 * Every group of `userId` with its number of contacts, in list order: [{ name: "Doctors", count: 2 }, …].
 * With a search, only groups with matching contacts, counting only those.
 * "family" and "Family" are one group (NOCASE); the name shown is the capitalized spelling if any.
 */
export function groupCounts(
	db: Database,
	userId: number,
	search = '',
	searchFields: readonly SearchField[] = ALL_SEARCH_FIELDS
): GroupCount[] {
	const matching = searchCondition(search, searchFields);
	// The search only decides what is counted (a condition is 1 or 0), not which rows are read: the name
	// comes from all contacts of a group, so a group isn't called "family" in one search and "Family" in another.
	return db
		.query<GroupCount, (string | number)[]>(
			`SELECT MIN(group_name COLLATE BINARY) AS name, ${matching ? `SUM(${matching.sql})` : 'COUNT(*)'} AS count
			 FROM contacts WHERE user_id = ? GROUP BY group_name HAVING count > 0 ORDER BY group_name`
		)
		.all(...(matching?.params ?? []), userId);
}

/** Number of contacts in `userId`'s phone book. */
export function countContacts(db: Database, userId: number): number {
	return db.query<{ n: number }, [number]>('SELECT COUNT(*) AS n FROM contacts WHERE user_id = ?').get(userId)!.n;
}

/**
 * Every contact of one user matching `search` in `searchFields` (all contacts without a search), in the
 * phone book's order (groups, then subgroup and position within a group). Uses the same condition as the
 * list queries, so an export filtered by a search contains exactly the contacts the page shows.
 */
export function listContacts(
	db: Database,
	userId: number,
	search = '',
	searchFields: readonly SearchField[] = ALL_SEARCH_FIELDS
): Contact[] {
	const matching = searchCondition(search, searchFields);
	const rows = db
		.query<ContactRow, (string | number)[]>(
			`${SELECT_CONTACT} WHERE user_id = ?${matching ? ` AND ${matching.sql}` : ''} ORDER BY group_name, subgroup, position, id`
		)
		.all(userId, ...(matching?.params ?? []));
	return attachFields(db, rows);
}

/** Every contact of one user, in the phone book's order (groups, then subgroup and position within a group). */
export function listAllContacts(db: Database, userId: number): Contact[] {
	return listContacts(db, userId);
}

/** A contact's place in its group's list order, for continuing a section after it. */
export function listPosition(contact: Contact): ListPosition {
	return [contact.subgroup, contact.position, contact.id];
}

/**
 * One chunk of a group's contacts in list order, continuing after `after` (from the start if omitted),
 * optionally only those matching `search`.
 * Continuing "after X" rather than "skip N" means deleting a contact never shifts the next chunk
 * and hides someone. `remaining` counts the (matching) contacts after this chunk.
 */
export function sectionChunk(
	db: Database,
	userId: number,
	groupName: string,
	after?: ListPosition,
	limit = SECTION_CHUNK_SIZE,
	search = '',
	searchFields: readonly SearchField[] = ALL_SEARCH_FIELDS
): { contacts: Contact[]; more: boolean; remaining: number } {
	const { where, params } = listFilter({ userId, groupName, after, search, searchFields });
	const rows = db
		.query<ContactRow, (string | number)[]>(`${SELECT_CONTACT} ${where} ${GROUP_ORDER} LIMIT ?`)
		.all(...params, limit + 1);
	const contacts = attachFields(db, rows.slice(0, limit));
	const more = rows.length > limit;
	const remaining = more
		? countInGroup(db, userId, groupName, listPosition(contacts.at(-1)!), search, searchFields)
		: 0;
	return { contacts, more, remaining };
}

/** Contacts in a group, optionally only those after a list position and/or matching a search. */
export function countInGroup(
	db: Database,
	userId: number,
	groupName: string,
	after?: ListPosition,
	search = '',
	searchFields: readonly SearchField[] = ALL_SEARCH_FIELDS
): number {
	const { where, params } = listFilter({ userId, groupName, after, search, searchFields });
	return db.query<{ n: number }, (string | number)[]>(`SELECT COUNT(*) AS n FROM contacts ${where}`).get(...params)!.n;
}

/**
 * Rewrites positions 1..N in the given order, for one group + subgroup of a user (the drag-and-drop
 * reorder). Returns false if `orderedIds` is not a valid reordering of that subgroup (duplicate or
 * foreign ids), leaving the database untouched. Only the listed contacts move; the rest keep their
 * positions.
 */
export function reorderContacts(db: Database, userId: number, groupName: string, subgroup: string, orderedIds: number[]): boolean {
	if (orderedIds.length === 0) return true;
	if (new Set(orderedIds).size !== orderedIds.length) return false;
	// Every listed id must belong to this user's group + subgroup.
	const placeholders = orderedIds.map(() => '?').join(',');
	const found = db
		.query<{ n: number }, (number | string)[]>(
			`SELECT COUNT(*) AS n FROM contacts WHERE id IN (${placeholders}) AND user_id = ? AND group_name = ? AND subgroup = ?`
		)
		.get(...orderedIds, userId, groupName, subgroup)!.n;
	if (found !== orderedIds.length) return false;

	const now = new Date().toISOString();
	const apply = db.transaction(() => {
		orderedIds.forEach((id, index) => {
			db.run(
				'UPDATE contacts SET position = ?, updated_at = ? WHERE id = ? AND user_id = ? AND group_name = ? AND subgroup = ?',
				[index + 1, now, id, userId, groupName, subgroup]
			);
		});
	});
	apply();
	return true;
}

/** URL-safe string for a list position (used as the `after` query parameter). */
export function encodeListPosition(position: ListPosition): string {
	return Buffer.from(JSON.stringify(position)).toString('base64url');
}

/** Inverse of encodeListPosition; null if it isn't a valid position. */
export function decodeListPosition(value: string): ListPosition | null {
	try {
		const position: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
		if (
			Array.isArray(position) &&
			position.length === 3 &&
			typeof position[0] === 'string' &&
			Number.isInteger(position[1]) &&
			Number.isInteger(position[2])
		) {
			return position as ListPosition;
		}
	} catch {
		// fall through
	}
	return null;
}
