import { error, json } from '@sveltejs/kit';
import QRCode from 'qrcode';
import { message } from '#lib/i18n/index.js';
import { verifyPassword } from '#lib/server/auth.js';
import { getDb } from '#lib/server/db.js';
import { appSecret } from '#lib/server/secret.js';
import {
	buildTotpUri,
	disableTwoFactor,
	enableTwoFactor,
	generateTotpSecret,
	isTwoFactorEnabled,
	verifyTotp
} from '#lib/server/two-factor.js';
import type { RequestHandler } from './$types';

// GET /account/two-factor: whether the signed-in user has 2FA enabled.
export const GET: RequestHandler = ({ locals }) => {
	if (!locals.user) error(401, 'Not signed in');
	return json({ enabled: isTwoFactorEnabled(getDb(), locals.user.id) });
};

// POST /account/two-factor: enable (begin → verify → enable), or disable, 2FA.
export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) error(401, 'Not signed in');
	const body = (await request.json().catch(() => null)) as {
		action?: unknown;
		secret?: unknown;
		code?: unknown;
		password?: unknown;
	} | null;
	const action = typeof body?.action === 'string' ? body.action : '';

	const db = getDb();
	const userId = locals.user.id;

	if (action === 'begin') {
		const secret = generateTotpSecret();
		const otpauthUri = buildTotpUri(locals.user.email, secret);
		const qrCodeDataUrl = await QRCode.toDataURL(otpauthUri);
		return json({ secret, otpauthUri, qrCodeDataUrl });
	}

	if (action === 'enable') {
		const secret = typeof body?.secret === 'string' ? body.secret.trim() : '';
		const code = typeof body?.code === 'string' ? body.code.trim() : '';
		if (!/^[A-Za-z2-7]{16,64}$/.test(secret)) {
			return json({ error: message('security.twoFactorInvalidSecret') }, { status: 400 });
		}
		if (!(await verifyTotp(secret, code))) {
			return json({ error: message('security.twoFactorCodeIncorrect') }, { status: 400 });
		}
		const recoveryCodes = await enableTwoFactor(db, userId, secret.toUpperCase(), appSecret());
		return json({ recoveryCodes });
	}

	if (action === 'disable') {
		const password = typeof body?.password === 'string' ? body.password : '';
		const row = db
			.query<{ password_hash: string }, [number]>('SELECT password_hash FROM users WHERE id = ?')
			.get(userId);
		if (!row || !(await verifyPassword(password, row.password_hash))) {
			return json({ error: message('security.wrongPassword') }, { status: 400 });
		}
		disableTwoFactor(db, userId);
		return json({ ok: true });
	}

	return json({ error: message('error.generic') }, { status: 400 });
};
