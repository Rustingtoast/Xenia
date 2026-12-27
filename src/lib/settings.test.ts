import { expect, test } from 'bun:test';
import { SettingsTab } from './settings.js';

test('the settings dialog has three tabs', () => {
	expect(String(SettingsTab.General)).toBe('general');
	expect(String(SettingsTab.Security)).toBe('security');
	expect(String(SettingsTab.Updates)).toBe('updates');
});
