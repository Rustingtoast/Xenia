import { COOKIE_NOTICE_COOKIE } from '#lib/cookie-notice.js';
import { LOCALE_DEPENDENCY } from '#lib/i18n/index.js';
import { getDb } from '#lib/server/db.js';
import { MESSAGES } from '#lib/server/messages.js';
import { isTwoFactorEnabled } from '#lib/server/two-factor.js';
import { TWO_FACTOR_NOTICE_COOKIE } from '#lib/two-factor-notice.js';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, cookies, depends }) => {
	// Settings invalidates this after changing the language, so the new messages arrive without a reload.
	depends(LOCALE_DEPENDENCY);
	// Enabling/disabling 2FA invalidates this, so the recommendation notice updates without a reload.
	depends('app:two-factor');
	return {
		user: locals.user ? { id: locals.user.id, email: locals.user.email } : null,
		/** Whether the signed-in user has two-factor authentication turned on. */
		twoFactorEnabled: locals.user ? isTwoFactorEnabled(getDb(), locals.user.id) : false,
		/** The page's language (see hooks.server.ts), and only its messages: `t` in #lib/i18n/t.ts reads them. */
		locale: locals.locale,
		messages: MESSAGES[locals.locale],
		/** Show the cookie notice: not dismissed yet in this browser. */
		cookieNotice: !cookies.get(COOKIE_NOTICE_COOKIE),
		/** Show the one-time 2FA recommendation: not dismissed yet in this browser. */
		twoFactorNotice: !cookies.get(TWO_FACTOR_NOTICE_COOKIE)
	};
};
