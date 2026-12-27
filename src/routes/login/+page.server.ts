import { fail, redirect } from '@sveltejs/kit';
import { message, type Translatable } from '#lib/i18n/index.js';
import { createSession, setSessionCookie, verifyLogin } from '#lib/server/auth.js';
import { getDb } from '#lib/server/db.js';
import { isRateLimited, rateLimit, resetRateLimit } from '#lib/server/rate-limit.js';
import { appSecret } from '#lib/server/secret.js';
import {
	consumeRecoveryCode,
	createTwoFactorPendingToken,
	isTwoFactorEnabled,
	readTwoFactorPendingToken,
	verifyTwoFactorCode
} from '#lib/server/two-factor.js';
import { getUpdater } from '#lib/server/updates.js';
import type { Actions, PageServerLoad } from './$types';

const LOGIN_ATTEMPT_LIMIT = 10; // failed attempts per IP
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

// The form data the login page renders. `pending` marks the second (2FA) step; `email` is echoed so the
// page can show whose account it is.
type LoginForm = { error?: Translatable; pending?: string; email?: string };

export const load: PageServerLoad = ({ locals }) => {
	if (locals.user) redirect(307, '/');
};

export const actions: Actions = {
	default: async ({ request, url, locals, cookies, getClientAddress }) => {
		if (locals.user) redirect(303, '/');
		const data = await request.formData();
		const email = String(data.get('email') ?? '');
		const password = String(data.get('password') ?? '');
		const pending = String(data.get('pending') ?? '');
		const code = String(data.get('code') ?? '').trim();

		const key = `login:${getClientAddress()}`;
		if (isRateLimited(key, LOGIN_ATTEMPT_LIMIT, LOGIN_WINDOW_MS)) {
			return fail(429, {
				error: message('login.tooManyAttempts'),
				pending: pending || undefined,
				email: email || undefined
			} as LoginForm);
		}

		const db = getDb();
		const secret = appSecret();

		// Step 2: the password was verified; now check the second factor before creating a session.
		if (pending) {
			const pendingUser = await readTwoFactorPendingToken(pending, secret);
			if (!pendingUser) {
				return fail(400, { error: message('login.incorrect') } as LoginForm);
			}
			const valid =
				(await verifyTwoFactorCode(db, pendingUser.userId, code, secret)) ||
				consumeRecoveryCode(db, pendingUser.userId, code);
			if (!valid) {
				rateLimit(key, LOGIN_ATTEMPT_LIMIT, LOGIN_WINDOW_MS);
				return fail(401, {
					error: message('login.twoFactorIncorrect'),
					pending,
					email: pendingUser.email
				} as LoginForm);
			}

			resetRateLimit(key);
			const { token } = createSession(db, pendingUser.userId);
			setSessionCookie(cookies, token, url.protocol === 'https:');
			void getUpdater().check();
			redirect(303, '/');
		}

		const user = await verifyLogin(db, email, password);
		if (!user) {
			rateLimit(key, LOGIN_ATTEMPT_LIMIT, LOGIN_WINDOW_MS);
			return fail(401, { error: message('login.incorrect') } as LoginForm);
		}

		// Step 1 succeeded: if 2FA is on, hand over to the code step instead of creating a session now.
		if (isTwoFactorEnabled(db, user.id)) {
			resetRateLimit(key);
			return { pending: await createTwoFactorPendingToken(user.id, user.email, secret), email } as LoginForm;
		}

		resetRateLimit(key);
		const { token } = createSession(db, user.id);
		setSessionCookie(cookies, token, url.protocol === 'https:');
		// Signing in triggers an update check; the result shows up in the navbar (or Settings).
		void getUpdater().check();
		redirect(303, '/');
	}
};
