import { beforeEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { TEST_USER_ID, testDatabase } from './test-helpers.js';
import {
	RECOVERY_CODE_COUNT,
	base32Decode,
	base32Encode,
	buildTotpUri,
	consumeRecoveryCode,
	createTwoFactorPendingToken,
	disableTwoFactor,
	enableTwoFactor,
	generateTotpSecret,
	hotp,
	isTwoFactorEnabled,
	readTwoFactorPendingToken,
	verifyTotp,
	verifyTwoFactorCode
} from './two-factor.js';

const APP_SECRET = 'test-secret';
let db: Database;
beforeEach(() => {
	db = testDatabase();
});

describe('base32', () => {
	test('encodes and decodes bytes losslessly', () => {
		const bytes = new Uint8Array([0x66, 0x6f, 0x6f, 0x62, 0x61, 0x72]); // "foobar"
		expect(base32Encode(bytes)).toBe('MZXW6YTBOI');
		expect([...base32Decode('MZXW6YTBOI')!]).toEqual([...bytes]);
	});

	test('decode is case-insensitive and ignores separators', () => {
		const decoded = base32Decode('gezd gnbv gy3t qojq gezd gnbv gy3t qojq')!;
		expect(new TextDecoder().decode(decoded)).toBe('12345678901234567890');
	});
});

describe('TOTP (RFC 6238 test vectors)', () => {
	// The RFC 6238 secret as base32, and the 6-digit codes at the standard test times.
	const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

	test('produces the expected HOTP values for each counter', async () => {
		const secret = base32Decode(SECRET)!;
		expect(await hotp(secret, 1)).toBe('287082');
		expect(await hotp(secret, 37037036)).toBe('081804');
		expect(await hotp(secret, 37037037)).toBe('050471');
		expect(await hotp(secret, 41152263)).toBe('005924');
		expect(await hotp(secret, 66666666)).toBe('279037');
		expect(await hotp(secret, 666666666)).toBe('353130');
	});

	test('verifyTotp accepts the current code and rejects a wrong one', async () => {
		expect(await verifyTotp(SECRET, '287082', 59_000)).toBe(true);
		expect(await verifyTotp(SECRET, '000000', 59_000)).toBe(false);
		expect(await verifyTotp(SECRET, '287082', 30 * 30 * 1000)).toBe(false); // expired a window ago
	});

	test('verifyTotp accepts the neighbouring windows for clock drift', async () => {
		expect(await verifyTotp(SECRET, '287082', 89_000)).toBe(true); // counter 2, ±1 covers counter 1
		expect(await verifyTotp(SECRET, '287082', 119_000)).toBe(false); // counter 3, out of range
	});
});

describe('secret generation and URI', () => {
	test('generates a base32 secret of 160 bits', () => {
		const secret = generateTotpSecret();
		expect(secret).toMatch(/^[A-Z2-7]{32}$/);
		expect(base32Decode(secret)!.length).toBe(20);
	});

	test('builds an otpauth URI with the label, secret and issuer', () => {
		const uri = buildTotpUri('a@b.co', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567');
		expect(uri).toBe(
			'otpauth://totp/Xenia%3Aa%40b.co?secret=ABCDEFGHIJKLMNOPQRSTUVWXYZ234567&issuer=Xenia&algorithm=SHA1&digits=6&period=30'
		);
	});
});

describe('enable and disable', () => {
	test('enableTwoFactor stores the secret encrypted, not plaintext', async () => {
		const codes = await enableTwoFactor(db, TEST_USER_ID, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', APP_SECRET);
		expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
		expect(isTwoFactorEnabled(db, TEST_USER_ID)).toBe(true);

		const stored = db
			.query<{ secret_encrypted: string }, [number]>('SELECT secret_encrypted FROM two_factor WHERE user_id = ?')
			.get(TEST_USER_ID)!.secret_encrypted;
		expect(stored).not.toContain('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567');
	});

	test('verifyTwoFactorCode checks the stored (decrypted) secret', async () => {
		await enableTwoFactor(db, TEST_USER_ID, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', APP_SECRET);
		expect(await verifyTwoFactorCode(db, TEST_USER_ID, '287082', APP_SECRET, 59_000)).toBe(true);
		expect(await verifyTwoFactorCode(db, TEST_USER_ID, '000000', APP_SECRET, 59_000)).toBe(false);
	});

	test('the encrypted secret cannot be read with another app secret', async () => {
		await enableTwoFactor(db, TEST_USER_ID, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', APP_SECRET);
		expect(await verifyTwoFactorCode(db, TEST_USER_ID, '287082', 'another-secret', 59_000)).toBe(false);
	});

	test('disableTwoFactor removes the secret and the recovery codes', async () => {
		await enableTwoFactor(db, TEST_USER_ID, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', APP_SECRET);
		disableTwoFactor(db, TEST_USER_ID);
		expect(isTwoFactorEnabled(db, TEST_USER_ID)).toBe(false);
		expect(db.query<{ n: number }, [number]>('SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ?').get(TEST_USER_ID)!.n).toBe(0);
	});

	test('isTwoFactorEnabled and verifyTwoFactorCode are false before 2FA is enabled', async () => {
		expect(isTwoFactorEnabled(db, TEST_USER_ID)).toBe(false);
		expect(await verifyTwoFactorCode(db, TEST_USER_ID, '287082', APP_SECRET, 59_000)).toBe(false);
	});

	test('re-enabling replaces the previous recovery codes', async () => {
		const first = await enableTwoFactor(db, TEST_USER_ID, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', APP_SECRET);
		const second = await enableTwoFactor(db, TEST_USER_ID, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', APP_SECRET);

		expect(consumeRecoveryCode(db, TEST_USER_ID, first[0])).toBe(false); // replaced
		expect(consumeRecoveryCode(db, TEST_USER_ID, second[0])).toBe(true);
	});
});

describe('recovery codes', () => {
	test('each code works exactly once, case- and separator-insensitively', async () => {
		const codes = await enableTwoFactor(db, TEST_USER_ID, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', APP_SECRET);
		const first = codes[0];
		expect(consumeRecoveryCode(db, TEST_USER_ID, first)).toBe(true);
		expect(consumeRecoveryCode(db, TEST_USER_ID, first)).toBe(false);
		expect(consumeRecoveryCode(db, TEST_USER_ID, first.toLowerCase().replace(/-/g, ' '))).toBe(false);
	});

	test("a code can't be used for another user", async () => {
		const codes = await enableTwoFactor(db, TEST_USER_ID, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', APP_SECRET);
		expect(consumeRecoveryCode(db, TEST_USER_ID + 1, codes[0])).toBe(false);
		expect(consumeRecoveryCode(db, TEST_USER_ID, codes[0])).toBe(true); // still available for its owner
	});

	test('codes are stored hashed, not plaintext', async () => {
		const codes = await enableTwoFactor(db, TEST_USER_ID, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', APP_SECRET);
		const stored = db
			.query<{ code_hash: string }, []>('SELECT code_hash FROM recovery_codes ORDER BY id')
			.all()
			.map((row) => row.code_hash);
		expect(stored).toHaveLength(RECOVERY_CODE_COUNT);
		for (const code of codes) expect(stored).not.toContain(code);
		for (const hash of stored) expect(hash).toMatch(/^[0-9a-f]{64}$/);
	});
});

describe('pending login token', () => {
	test('round-trips the user id and email, and expires', async () => {
		const now = Date.now();
		const token = await createTwoFactorPendingToken(TEST_USER_ID, 'a@b.co', APP_SECRET, now);
		expect(await readTwoFactorPendingToken(token, APP_SECRET, now + 1)).toEqual({
			userId: TEST_USER_ID,
			email: 'a@b.co'
		});
		expect(await readTwoFactorPendingToken(token, APP_SECRET, now + 5 * 60 * 1000 + 1)).toBeNull();
	});

	test('rejects a forged or foreign token', async () => {
		const token = await createTwoFactorPendingToken(TEST_USER_ID, 'a@b.co', APP_SECRET);
		expect(await readTwoFactorPendingToken(token, 'another-secret')).toBeNull();
		expect(await readTwoFactorPendingToken('forged', APP_SECRET)).toBeNull();
		expect(await readTwoFactorPendingToken('', APP_SECRET)).toBeNull();
	});
});
