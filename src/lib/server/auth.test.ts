import { beforeEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import { openDatabase } from './db.js';
import {
	PASSWORD_MIN_LENGTH,
	SESSION_COOKIE,
	SESSION_DURATION_MS,
	changePassword,
	clearSessionCookie,
	createSession,
	createUser,
	deleteOtherSessions,
	deleteSession,
	findUserByEmail,
	hashPassword,
	hashToken,
	isValidEmail,
	isValidPassword,
	normalizeEmail,
	sessionUser,
	setSessionCookie,
	verifyLogin,
	verifyPassword
} from './auth.js';

let db: Database;
beforeEach(() => {
	db = openDatabase(':memory:');
});

describe('password hashing', () => {
	test('hashes with argon2id and verifies, rejecting the wrong password', async () => {
		const hash = await hashPassword('correct horse battery staple');
		expect(hash.startsWith('$argon2id$')).toBe(true);
		expect(hash).not.toContain('correct');
		expect(await verifyPassword('correct horse battery staple', hash)).toBe(true);
		expect(await verifyPassword('wrong', hash)).toBe(false);
	});

	test('verifyPassword returns false for a malformed hash', async () => {
		expect(await verifyPassword('anything', 'not-a-hash')).toBe(false);
	});
});

describe('validation', () => {
	test('normalizeEmail trims and lowercases', () => {
		expect(normalizeEmail('  Foo@Bar.COM ')).toBe('foo@bar.com');
	});

	test('isValidEmail accepts only plausible addresses', () => {
		expect(isValidEmail('a@b.co')).toBe(true);
		expect(isValidEmail('a+b@example.com')).toBe(true);
		expect(isValidEmail('not-an-email')).toBe(false);
		expect(isValidEmail('a@b')).toBe(false); // no dot in the domain
		expect(isValidEmail('a b@c.co')).toBe(false); // space
	});

	test('isValidEmail caps the length at 254 characters', () => {
		expect(isValidEmail('a'.repeat(249) + '@b.co')).toBe(true); // 254 characters
		expect(isValidEmail('a'.repeat(250) + '@b.co')).toBe(false); // 255 characters
	});

	test('isValidPassword enforces a minimum length', () => {
		expect(isValidPassword('a'.repeat(PASSWORD_MIN_LENGTH))).toBe(true);
		expect(isValidPassword('short')).toBe(false);
	});

	test('isValidPassword caps the length at 128 characters', () => {
		expect(isValidPassword('a'.repeat(128))).toBe(true);
		expect(isValidPassword('a'.repeat(129))).toBe(false);
	});
});

describe('users', () => {
	test('creates and finds a user, email case-insensitive', async () => {
		const user = (await createUser(db, 'Foo@Bar.com', 'password-123'))!;
		expect(user.email).toBe('foo@bar.com');
		expect(findUserByEmail(db, 'FOO@bar.com')).toEqual(user);
		expect(findUserByEmail(db, 'nobody@x.com')).toBeNull();
	});

	test('createUser returns null for a duplicate email, case-insensitively', async () => {
		expect(await createUser(db, 'a@b.co', 'password-123')).not.toBeNull();
		expect(await createUser(db, 'A@B.CO', 'another-password')).toBeNull();
	});

	test('verifyLogin checks the password, also for an unknown email', async () => {
		await createUser(db, 'a@b.co', 'password-123');
		expect(await verifyLogin(db, 'A@B.CO', 'password-123')).toMatchObject({ email: 'a@b.co' });
		expect(await verifyLogin(db, 'a@b.co', 'wrong-password')).toBeNull();
		expect(await verifyLogin(db, 'nobody@x.co', 'password-123')).toBeNull();
	});

	test('verifyLogin rejects an oversized password without hashing it', async () => {
		await createUser(db, 'a@b.co', 'password-123');
		expect(await verifyLogin(db, 'a@b.co', 'x'.repeat(129))).toBeNull();
	});

	test('changePassword verifies the current password and updates the stored hash', async () => {
		const user = (await createUser(db, 'a@b.co', 'password-123'))!;
		expect(await changePassword(db, user.id, 'wrong-password', 'new-password-456')).toBe(false);
		expect(await verifyLogin(db, 'a@b.co', 'password-123')).not.toBeNull();

		expect(await changePassword(db, user.id, 'password-123', 'new-password-456')).toBe(true);
		expect(await verifyLogin(db, 'a@b.co', 'password-123')).toBeNull();
		expect(await verifyLogin(db, 'a@b.co', 'new-password-456')).not.toBeNull();
	});

	test('changePassword rejects an oversized current password and an unknown user', async () => {
		const user = (await createUser(db, 'a@b.co', 'password-123'))!;
		expect(await changePassword(db, user.id, 'x'.repeat(129), 'new-password-456')).toBe(false);
		expect(await changePassword(db, 999, 'password-123', 'new-password-456')).toBe(false);
		// Neither touched the stored hash.
		expect(await verifyLogin(db, 'a@b.co', 'password-123')).not.toBeNull();
	});
});

describe('sessions', () => {
	test('sessionUser resolves the user, storing only a hash of the token', async () => {
		const user = (await createUser(db, 'a@b.co', 'password-123'))!;
		const { token } = createSession(db, user.id);

		expect(sessionUser(db, token)).toEqual(user);

		const stored = db.query<{ token_hash: string }, []>('SELECT token_hash FROM sessions').get()!.token_hash;
		expect(stored).not.toBe(token);
		expect(stored).toMatch(/^[0-9a-f]{64}$/); // SHA-256 hex
	});

	test('sessionUser rejects unknown or expired tokens', async () => {
		const user = (await createUser(db, 'a@b.co', 'password-123'))!;
		const { token } = createSession(db, user.id);

		expect(sessionUser(db, 'not-a-real-token')).toBeNull();
		expect(sessionUser(db, token, Date.now() + 31 * 24 * 60 * 60 * 1000)).toBeNull();
	});

	test('deleteSession invalidates the token', async () => {
		const user = (await createUser(db, 'a@b.co', 'password-123'))!;
		const { token } = createSession(db, user.id);
		deleteSession(db, token);
		expect(sessionUser(db, token)).toBeNull();
	});

	test('deleteOtherSessions signs out other devices but keeps the current session', async () => {
		const user = (await createUser(db, 'a@b.co', 'password-123'))!;
		const other = (await createUser(db, 'other@b.co', 'password-123'))!;
		const current = createSession(db, user.id);
		const second = createSession(db, user.id);
		const otherUser = createSession(db, other.id);

		deleteOtherSessions(db, user.id, current.token);
		expect(sessionUser(db, current.token)).not.toBeNull();
		expect(sessionUser(db, second.token)).toBeNull();
		expect(sessionUser(db, otherUser.token)).not.toBeNull();
	});
});

describe('session tokens and cookies', () => {
	test('hashToken returns the SHA-256 of the token', () => {
		expect(hashToken('abc')).toBe(createHash('sha256').update('abc').digest('hex'));
	});

	test('setSessionCookie writes the documented cookie, clearSessionCookie removes it', () => {
		const calls: unknown[][] = [];
		const cookies = {
			set: (...args: unknown[]) => calls.push(['set', ...args]),
			delete: (...args: unknown[]) => calls.push(['delete', ...args])
		} as unknown as Cookies;

		setSessionCookie(cookies, 'token-value', true);
		expect(calls[0]).toEqual([
			'set',
			SESSION_COOKIE,
			'token-value',
			{
				path: '/',
				httpOnly: true,
				sameSite: 'lax',
				secure: true,
				maxAge: Math.floor(SESSION_DURATION_MS / 1000)
			}
		]);

		clearSessionCookie(cookies);
		expect(calls[1]).toEqual(['delete', SESSION_COOKIE, { path: '/' }]);
	});
});
