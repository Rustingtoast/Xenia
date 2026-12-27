import { expect, test } from 'bun:test';
import { Theme, isTheme } from './theme.js';

test('isTheme recognizes only the two themes', () => {
	expect(isTheme(Theme.Light)).toBe(true);
	expect(isTheme(Theme.Dark)).toBe(true);
	expect(isTheme('light')).toBe(true);
	expect(isTheme('dark')).toBe(true);
	expect(isTheme('system')).toBe(false);
	expect(isTheme(null)).toBe(false);
	expect(isTheme(undefined)).toBe(false);
});
