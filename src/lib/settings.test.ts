import { expect, test } from 'bun:test';
import { SettingsTab } from './settings.js';

test('the settings dialog has three tabs', () => {
	expect(SettingsTab.General).toBe('general');
	expect(SettingsTab.Security).toBe('security');
	expect(SettingsTab.Updates).toBe('updates');
});
