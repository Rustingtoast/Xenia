import { expect, test } from 'bun:test';
import { COOKIE_NOTICE_COOKIE, COOKIE_NOTICE_MAX_AGE } from './cookie-notice.js';

test('the cookie notice uses the documented cookie and age', () => {
	expect(COOKIE_NOTICE_COOKIE).toBe('cookie-notice');
	expect(COOKIE_NOTICE_MAX_AGE).toBe(365 * 24 * 60 * 60);
});
