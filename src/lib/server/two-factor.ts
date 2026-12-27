import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';

// Two-factor authentication: TOTP (RFC 6238) via an authenticator app, opt-in per user.
// The TOTP secret is stored AES-GCM-encrypted at rest (like the undo tokens in undo.ts), and recovery
// codes are stored as SHA-256 hashes (like session tokens), shown once when 2FA is enabled.

export const APP_NAME = 'Xenia';
/** How many recovery codes to issue when 2FA is enabled. */
export const RECOVERY_CODE_COUNT = 10;
/** RFC 6238: the code changes every 30 seconds. */
const TOTP_PERIOD_SECONDS = 30;
/** A code is accepted for the current and one neighbouring window, to tolerate clock drift. */
const TOTP_DRIFT_STEPS = 1;
/** How long a login stays on the 2FA step (the pending token is encrypted and expires). */
export const TWO_FACTOR_PENDING_MS = 5 * 60 * 1000;

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

// The app secret (XENIA_SECRET) is the encryption key. A distinct derivation string per purpose, so an
// encrypted value can't be swapped for another kind (undo token vs TOTP secret vs pending login).
const SECRET_PURPOSE = new TextEncoder().encode('xenia:totp-secret');
const PENDING_PURPOSE = new TextEncoder().encode('xenia:totp-pending');

// -----------------------------------------------------------------------------------------------------------
// Base32 (RFC 4648, uppercase, no padding) — the alphabet TOTP secrets use.
// -----------------------------------------------------------------------------------------------------------

export function base32Encode(bytes: Uint8Array): string {
	let bits = 0;
	let value = 0;
	let output = '';
	for (const byte of bytes) {
		value = (value << 8) | byte;
		bits += 8;
		while (bits >= 5) {
			output += BASE32_ALPHABET[(value >>> (bits - 5)) & 0x1f];
			bits -= 5;
		}
		value &= (1 << bits) - 1; // keep only the buffered bits, so `value` never overflows 32 bits
	}
	if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 0x1f];
	return output;
}

export function base32Decode(input: string): Uint8Array<ArrayBuffer> | null {
	const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
	let bits = 0;
	let value = 0;
	const output: number[] = [];
	for (const char of cleaned) {
		const index = BASE32_ALPHABET.indexOf(char);
		if (index === -1) return null;
		value = (value << 5) | index;
		bits += 5;
		if (bits >= 8) {
			output.push((value >>> (bits - 8)) & 0xff);
			bits -= 8;
		}
		value &= (1 << bits) - 1; // keep only the buffered bits, so `value` never overflows 32 bits
	}
	return new Uint8Array(output);
}

// -----------------------------------------------------------------------------------------------------------
// TOTP (RFC 6238): HMAC-SHA1 over an 8-byte big-endian counter, truncated to 6 digits.
// -----------------------------------------------------------------------------------------------------------

/** The RFC 6238 HOTP value for a counter, as 6 digits. Exported for the RFC test vectors. */
export async function hotp(secret: Uint8Array<ArrayBuffer>, counter: number): Promise<string> {
	const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-1' }, false, [
		'sign'
	]);
	const message = new Uint8Array(8);
	const view = new DataView(message.buffer);
	view.setUint32(0, Math.floor(counter / 0x100000000));
	view.setUint32(4, counter >>> 0);
	const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
	const offset = mac[mac.length - 1] & 0x0f;
	const binary =
		((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
	return String(binary % 1_000_000).padStart(6, '0');
}

/** True if `code` is the current TOTP code for the base32 `secret` (accepting one step of clock drift). */
export async function verifyTotp(secret: string, code: string, now = Date.now()): Promise<boolean> {
	if (!/^\d{6}$/.test(code)) return false;
	const decoded = base32Decode(secret);
	if (!decoded) return false;
	const counter = Math.floor(now / 1000 / TOTP_PERIOD_SECONDS);
	for (let offset = -TOTP_DRIFT_STEPS; offset <= TOTP_DRIFT_STEPS; offset++) {
		if ((await hotp(decoded, counter + offset)) === code) return true;
	}
	return false;
}

/** A fresh base32 TOTP secret (160 bits), to show to the user and store encrypted. */
export function generateTotpSecret(): string {
	return base32Encode(crypto.getRandomValues(new Uint8Array(20)));
}

/** The otpauth:// URI the authenticator app scans or the user pastes. */
export function buildTotpUri(email: string, secret: string, issuer = APP_NAME): string {
	const label = encodeURIComponent(`${issuer}:${email}`);
	return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${TOTP_PERIOD_SECONDS}`;
}

// -----------------------------------------------------------------------------------------------------------
// Encrypting the TOTP secret at rest (the same AES-GCM pattern as undo.ts).
// -----------------------------------------------------------------------------------------------------------

async function secretKey(appSecret: string): Promise<CryptoKey> {
	const material = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`totp secret:${appSecret}`));
	return crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function encryptTotpSecret(totpSecret: string, appSecret: string): Promise<string> {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const ciphertext = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv, additionalData: SECRET_PURPOSE },
		await secretKey(appSecret),
		new TextEncoder().encode(totpSecret)
	);
	return Buffer.concat([iv, new Uint8Array(ciphertext)]).toString('base64url');
}

async function decryptTotpSecret(encrypted: string, appSecret: string): Promise<string | null> {
	try {
		const bytes = Buffer.from(encrypted, 'base64url');
		if (bytes.length < 13) return null;
		const plaintext = await crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: SECRET_PURPOSE },
			await secretKey(appSecret),
			bytes.subarray(12)
		);
		return new TextDecoder().decode(plaintext);
	} catch {
		return null;
	}
}

// -----------------------------------------------------------------------------------------------------------
// Recovery codes: random, single-use, stored as SHA-256 hashes. Shown once when enabling 2FA.
// -----------------------------------------------------------------------------------------------------------

function generateRecoveryCode(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(10));
	const encoded = base32Encode(bytes); // 16 characters
	return `${encoded.slice(0, 4)}-${encoded.slice(4, 8)}-${encoded.slice(8, 12)}-${encoded.slice(12, 16)}`;
}

/** Recovery codes are matched loosely (case and separators ignored). */
function normalizeRecoveryCode(code: string): string {
	return code.toUpperCase().replace(/[^A-Z2-7]/g, '');
}

function hashRecoveryCode(code: string): string {
	return createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');
}

// -----------------------------------------------------------------------------------------------------------
// Database operations.
// -----------------------------------------------------------------------------------------------------------

export function isTwoFactorEnabled(db: Database, userId: number): boolean {
	return db.query<{ n: number }, [number]>('SELECT COUNT(*) AS n FROM two_factor WHERE user_id = ?').get(userId)!
		.n > 0;
}

/**
 * Enables 2FA for the user: stores the (encrypted) TOTP secret and a fresh set of recovery-code hashes,
 * replacing any previous ones. Returns the plaintext recovery codes, to show once.
 */
export async function enableTwoFactor(
	db: Database,
	userId: number,
	totpSecret: string,
	appSecret: string,
	now = Date.now()
): Promise<string[]> {
	const encrypted = await encryptTotpSecret(totpSecret, appSecret);
	const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => generateRecoveryCode());
	db.transaction(() => {
		db.query<null, [number, string, string]>(
			'INSERT INTO two_factor (user_id, secret_encrypted, enabled_at) VALUES (?, ?, ?) ' +
				'ON CONFLICT(user_id) DO UPDATE SET secret_encrypted = excluded.secret_encrypted, enabled_at = excluded.enabled_at'
		).run(userId, encrypted, new Date(now).toISOString());
		db.query('DELETE FROM recovery_codes WHERE user_id = ?').run(userId);
		for (const code of codes) {
			db.query<null, [number, string, string]>(
				'INSERT INTO recovery_codes (user_id, code_hash, created_at) VALUES (?, ?, ?)'
			).run(userId, hashRecoveryCode(code), new Date(now).toISOString());
		}
	})();
	return codes;
}

/** True if `code` is a valid TOTP code for the user's stored secret. */
export async function verifyTwoFactorCode(
	db: Database,
	userId: number,
	code: string,
	appSecret: string,
	now = Date.now()
): Promise<boolean> {
	const row = db
		.query<{ secret_encrypted: string }, [number]>('SELECT secret_encrypted FROM two_factor WHERE user_id = ?')
		.get(userId);
	if (!row) return false;
	const secret = await decryptTotpSecret(row.secret_encrypted, appSecret);
	if (!secret) return false;
	return verifyTotp(secret, code, now);
}

/** True and consumes the code if it matches one of the user's recovery codes. */
export function consumeRecoveryCode(db: Database, userId: number, code: string): boolean {
	const hash = hashRecoveryCode(code);
	const existing = db
		.query<{ id: number }, [number, string]>('SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ?')
		.get(userId, hash);
	if (!existing) return false;
	db.query('DELETE FROM recovery_codes WHERE id = ?').run(existing.id);
	return true;
}

/** Turns 2FA off, dropping the secret and any remaining recovery codes. */
export function disableTwoFactor(db: Database, userId: number): void {
	db.transaction(() => {
		db.query('DELETE FROM recovery_codes WHERE user_id = ?').run(userId);
		db.query('DELETE FROM two_factor WHERE user_id = ?').run(userId);
	})();
}

// -----------------------------------------------------------------------------------------------------------
// The pending login token: issued after a correct password, when 2FA is on. Carries the verified user to the
// code step without granting a session by itself.
// -----------------------------------------------------------------------------------------------------------

type PendingPayload = { userId: number; email: string; expiresAt: number };

export async function createTwoFactorPendingToken(
	userId: number,
	email: string,
	appSecret: string,
	now = Date.now()
): Promise<string> {
	const payload: PendingPayload = { userId, email, expiresAt: now + TWO_FACTOR_PENDING_MS };
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const ciphertext = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv, additionalData: PENDING_PURPOSE },
		await secretKey(appSecret),
		new TextEncoder().encode(JSON.stringify(payload))
	);
	return Buffer.concat([iv, new Uint8Array(ciphertext)]).toString('base64url');
}

export async function readTwoFactorPendingToken(
	token: string,
	appSecret: string,
	now = Date.now()
): Promise<{ userId: number; email: string } | null> {
	try {
		const bytes = Buffer.from(token, 'base64url');
		if (bytes.length < 13) return null;
		const plaintext = await crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: PENDING_PURPOSE },
			await secretKey(appSecret),
			bytes.subarray(12)
		);
		const payload = JSON.parse(new TextDecoder().decode(plaintext)) as PendingPayload;
		return payload.expiresAt > now ? { userId: payload.userId, email: payload.email } : null;
	} catch {
		return null;
	}
}
