import type { Database } from 'bun:sqlite';
import { createUser, findUserByEmail } from './auth.js';
import { createContact } from './contacts.js';

/** The demo account the sample contacts belong to (shown after seeding). */
export const DEMO_EMAIL = 'demo@xenia.local';
export const DEMO_PASSWORD = 'demo-password';

// Fictional sample contacts for local development and manual testing.
// Phone numbers use the 555-01xx range, which is reserved for fiction, and mix
// formats on purpose so search and display can be tried against them.
// [group, label, phone, description?] – some descriptions are long or multi-line on purpose,
// to try the cropping and the "full description" dialog; some contacts have none.
export const SAMPLE_CONTACTS: [string, string, string, string?][] = [
	['Family', 'Zurich', '+1 555-0101', 'Mum'],
	['Family', 'Zurich', '+1 555-0102', 'Dad, mobile. Prefers text messages during the day.'],
	['Family', 'Geneva', '(555) 010-0103', 'Aunt Claire'],
	['Family', 'Bern', '555 0104'],
	['Friends', 'Zurich', '+1 555 0105', 'Marco – climbing on Thursdays'],
	['Friends', 'Basel', '555-0106'],
	['Friends', 'Basel', '555.0107', 'Lena'],
	['Friends', 'Lausanne', '+1 (555) 010-0108'],
	['Friends', 'Geneva', '555/0109', 'Sam (old number, check before calling)'],
	['Work', 'Zurich', '+1 555-0110', 'Reception, main building.\nAsk for the facility manager if the door code changed.'],
	['Work', 'Zurich', '+1 555-0111', 'IT helpdesk'],
	['Work', 'Zurich', '+1 555-0112'],
	['Work', 'Bern', '555 0113', 'Branch office Bern'],
	['Work', 'Remote', '+1 555 0114', 'On-call phone. Only for outages outside office hours; during the day use the helpdesk instead.'],
	['Doctors', 'Zurich', '555-0115', 'Dr. Weber, family doctor.\nOpening hours: Mon–Fri 8–12 and 14–18.\nEmergencies outside these hours: call the emergency practice.'],
	['Doctors', 'Bern', '(555) 010-0116', 'Dentist'],
	['Emergency', 'Zurich', '+1 555-0117', 'Emergency practice (nights and weekends)'],
	['Emergency', 'Basel', '+1 555-0118'],
	['Neighbours', 'Zurich', '555 0119', 'Mrs. Keller, 2nd floor – has a spare key'],
	['Neighbours', 'Zurich', '555-0120'],
	['Services', 'Lausanne', '+1 555 0121', 'Plumber'],
	['Services', 'Geneva', '555.0122', 'Electrician'],
	['Services', 'Remote', '+1 (555) 010-0123', 'Internet provider support. Customer number is on the contract in the blue folder.'],
	['School', 'Bern', '555 0124', 'School office'],
	['School', 'Bern', '555-0125']
];

export type TestDataResult = {
	/** The demo account the sample contacts belong to (created on first run, reused after). */
	user: { id: number; email: string };
	/** Whether the demo account was just created (false when it already existed). */
	created: boolean;
	/** How many sample contacts were newly added. */
	added: number;
	/** How many contacts the account has in total now. */
	total: number;
};

/**
 * Creates the demo account (or reuses it, leaving its password alone) and loads the sample contacts
 * for it. Idempotent: contacts that already exist are skipped, and sample contacts from before
 * descriptions existed get theirs. Existing accounts keep their password, so re-running is safe.
 */
export async function loadTestData(db: Database, email: string, password: string): Promise<TestDataResult> {
	// Sample contacts need an owner: create the demo account on first run (idempotent).
	const existing = findUserByEmail(db, email);
	const user = existing ?? (await createUser(db, email, password));
	if (!user) {
		throw new Error(`Could not create the demo account ${email}.`);
	}

	// Contacts from before accounts existed have no owner and are never shown; drop them.
	db.run('DELETE FROM contacts WHERE user_id IS NULL');

	const existingContact = db.query<{ id: number; description: string }, [number, string, string, string]>(
		'SELECT id, description FROM contacts WHERE user_id = ? AND group_name = ? AND label = ? AND phone_number = ?'
	);
	let added = 0;
	for (const [groupName, label, phoneNumber, description = ''] of SAMPLE_CONTACTS) {
		const found = existingContact.get(user.id, groupName, label, phoneNumber);
		if (!found) {
			createContact(db, user.id, { groupName, label, phoneNumber, description });
			added++;
		} else if (!found.description && description) {
			// Sample contacts from before descriptions existed get theirs.
			db.run('UPDATE contacts SET description = ? WHERE id = ?', [description, found.id]);
		}
	}
	const total = db.query<{ n: number }, [number]>('SELECT COUNT(*) AS n FROM contacts WHERE user_id = ?').get(user.id)!.n;
	return { user, created: existing === null, added, total };
}
