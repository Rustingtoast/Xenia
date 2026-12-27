import { expect, test } from 'bun:test';
import { TWO_FACTOR_NOTICE_COOKIE, TWO_FACTOR_NOTICE_MAX_AGE } from './two-factor-notice.js';

test('the two-factor notice uses the documented cookie and age', () => {
	expect(TWO_FACTOR_NOTICE_COOKIE).toBe('two-factor-notice');
	expect(TWO_FACTOR_NOTICE_MAX_AGE).toBe(365 * 24 * 60 * 60);
});
