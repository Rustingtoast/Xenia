import { error, json } from '@sveltejs/kit';
import { message } from '#lib/i18n/index.js';
import {
	PASSWORD_MAX_LENGTH,
	PASSWORD_MIN_LENGTH,
	SESSION_COOKIE,
	changePassword,
	deleteOtherSessions,
	isValidPassword
} from '#lib/server/auth.js';
import { getDb } from '#lib/server/db.js';
import type { RequestHandler } from './$types';

// POST /account/password: change the signed-in user's password after verifying the current one.
// Other sessions are signed out; the current session stays signed in.
export const POST: RequestHandler = async ({ request, locals, cookies }) => {
	if (!locals.user) error(401, 'Not signed in');
	const body = (await request.json().catch(() => null)) as {
		currentPassword?: unknown;
		newPassword?: unknown;
		confirmPassword?: unknown;
	} | null;
	const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
	const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
	const confirmPassword = typeof body?.confirmPassword === 'string' ? body.confirmPassword : '';

	if (newPassword.length < PASSWORD_MIN_LENGTH) {
		return json(
			{ error: message('register.passwordTooShort', { min: PASSWORD_MIN_LENGTH }) },
			{ status: 400 }
		);
	}
	if (newPassword.length > PASSWORD_MAX_LENGTH) {
		return json({ error: message('validation.tooLong', { max: PASSWORD_MAX_LENGTH }) }, { status: 400 });
	}
	if (!isValidPassword(newPassword) || newPassword !== confirmPassword) {
		return json({ error: message('register.passwordMismatch') }, { status: 400 });
	}

	const db = getDb();
	if (!(await changePassword(db, locals.user.id, currentPassword, newPassword))) {
		return json({ error: message('security.wrongPassword') }, { status: 400 });
	}
	const token = cookies.get(SESSION_COOKIE);
	if (token) deleteOtherSessions(db, locals.user.id, token);
	return json({ ok: true });
};
