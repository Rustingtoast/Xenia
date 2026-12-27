// The one-time notice recommending two-factor authentication to signed-in users who have not enabled it.
// "Dismiss" hides it for a year: the cookie remembers the choice in this browser.

/** Set when the notice is dismissed; while it is there, the notice stays hidden. */
export const TWO_FACTOR_NOTICE_COOKIE = 'two-factor-notice';
export const TWO_FACTOR_NOTICE_MAX_AGE = 365 * 24 * 60 * 60; // 1 year, in seconds
