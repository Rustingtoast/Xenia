import { beforeEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { createUser, verifyLogin } from './auth.js';
import { listAllContacts } from './contacts.js';
import { openDatabase } from './db.js';
import { DEMO_EMAIL, DEMO_PASSWORD, SAMPLE_CONTACTS, loadTestData } from './test-data.js';

let db: Database;
beforeEach(() => {
	db = openDatabase(':memory:');
});

describe('loadTestData', () => {
	test('creates the demo account and loads the sample contacts', async () => {
		const result = await loadTestData(db, DEMO_EMAIL, DEMO_PASSWORD);

		expect(result.created).toBe(true);
		expect(result.added).toBe(SAMPLE_CONTACTS.length);
		expect(result.total).toBe(SAMPLE_CONTACTS.length);
		expect(result.user.email).toBe(DEMO_EMAIL);
		expect(await verifyLogin(db, DEMO_EMAIL, DEMO_PASSWORD)).toMatchObject({ email: DEMO_EMAIL });
		expect(listAllContacts(db, result.user.id)).toHaveLength(SAMPLE_CONTACTS.length);
	});

	test('is idempotent: re-running adds nothing and keeps one account', async () => {
		const first = await loadTestData(db, DEMO_EMAIL, DEMO_PASSWORD);
		const second = await loadTestData(db, DEMO_EMAIL, DEMO_PASSWORD);

		expect(second.created).toBe(false);
		expect(second.added).toBe(0);
		expect(second.total).toBe(first.total);
		expect(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM users').get()!.n).toBe(1);
	});

	test('seeds an existing account and leaves its password alone', async () => {
		await createUser(db, 'existing@xenia.local', 'original-password');

		const result = await loadTestData(db, 'existing@xenia.local', 'some-other-password');

		expect(result.created).toBe(false);
		expect(result.total).toBe(SAMPLE_CONTACTS.length);
		expect(await verifyLogin(db, 'existing@xenia.local', 'original-password')).not.toBeNull();
		expect(await verifyLogin(db, 'existing@xenia.local', 'some-other-password')).toBeNull();
	});

	test('does not delete contacts that already belong to the account', async () => {
		const user = (await createUser(db, 'existing@xenia.local', 'original-password'))!;
		db.run(
			'INSERT INTO contacts (user_id, group_name, subgroup, label, phone_number, description, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
			[user.id, 'Personal', '', 'Real', '555 9999', '', 1, new Date().toISOString(), new Date().toISOString()]
		);

		const result = await loadTestData(db, 'existing@xenia.local', 'original-password');

		expect(result.added).toBe(SAMPLE_CONTACTS.length);
		expect(result.total).toBe(SAMPLE_CONTACTS.length + 1);
	});
});
