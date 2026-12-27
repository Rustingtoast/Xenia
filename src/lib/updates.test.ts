import { describe, expect, test } from 'bun:test';
import {
	UpdateError,
	compareVersions,
	displayVersion,
	isNewerVersion,
	updateErrorKey,
	updatePercent
} from './updates.js';

describe('displayVersion', () => {
	test('adds the v prefix once', () => {
		expect(displayVersion('1.2.0')).toBe('v1.2.0');
		expect(displayVersion('v1.2.0')).toBe('v1.2.0');
		expect(displayVersion('v1.2.0-rc.1')).toBe('v1.2.0-rc.1');
	});

	test('handles empty and already-prefixed versions', () => {
		expect(displayVersion('')).toBe('');
		expect(displayVersion('   ')).toBe('');
		expect(displayVersion('V1.0.0')).toBe('V1.0.0');
		expect(displayVersion(' 1.0.0')).toBe('v1.0.0');
	});
});

describe('compareVersions', () => {
	test('compares numeric parts, not strings', () => {
		expect(compareVersions('0.10.0', '0.9.0')).toBe(1);
		expect(compareVersions('0.9.0', '0.10.0')).toBe(-1);
		expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
		expect(compareVersions('v1.2.3', '1.2.3')).toBe(0);
		expect(compareVersions('1.2', '1.2.0')).toBe(0);
	});

	test('handles prereleases', () => {
		expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBe(1);
		expect(compareVersions('1.0.0-rc.2', '1.0.0-rc.1')).toBe(1);
		expect(compareVersions('1.0.0-beta.1', '1.0.0-rc.1')).toBe(-1);
	});

	test('numeric prerelease identifiers sort before alphanumeric ones', () => {
		expect(compareVersions('1.0.0-1', '1.0.0-alpha')).toBe(-1);
		expect(compareVersions('1.0.0-alpha', '1.0.0-1')).toBe(1);
		// Numeric prerelease identifiers compare numerically, not as strings.
		expect(compareVersions('1.0.0-1.2', '1.0.0-1.10')).toBeLessThan(0);
		expect(compareVersions('1.0.0-1.10', '1.0.0-1.2')).toBeGreaterThan(0);
	});

	test('returns null for non-version strings', () => {
		expect(compareVersions('abc123', 'v1.0.0')).toBeNull();
		expect(compareVersions('abc123', 'abc123')).toBe(0);
	});
});

describe('isNewerVersion', () => {
	test('detects newer releases', () => {
		expect(isNewerVersion('v0.2.0', '0.1.0')).toBe(true);
		expect(isNewerVersion('v0.1.0', '0.1.0')).toBe(false);
		expect(isNewerVersion('v0.1.0', '0.2.0')).toBe(false);
		expect(isNewerVersion('v1.0.0', 'v1.0.0-rc.1')).toBe(true);
	});

	test('ignores build metadata (source installs ahead of a tag)', () => {
		expect(compareVersions('0.10.0+3.gabc123', '0.10.0')).toBe(0);
		expect(isNewerVersion('v0.10.0', 'v0.10.0+3.gabc123')).toBe(false);
		expect(isNewerVersion('v0.11.0', 'v0.10.0+3.gabc123')).toBe(true);
	});

	test('falls back to inequality when the versions are not numeric', () => {
		expect(isNewerVersion('v1.0.0', 'dev')).toBe(true);
		expect(isNewerVersion('same', 'same')).toBe(false);
	});
});

describe('updatePercent', () => {
	test('is null without progress or a known total', () => {
		expect(updatePercent(null)).toBeNull();
		expect(updatePercent({ downloaded: 5, total: 0 })).toBeNull();
		expect(updatePercent({ downloaded: 5, total: -1 })).toBeNull();
	});

	test('rounds and clamps to 0–100', () => {
		expect(updatePercent({ downloaded: 0, total: 100 })).toBe(0);
		expect(updatePercent({ downloaded: 33, total: 100 })).toBe(33);
		expect(updatePercent({ downloaded: 50, total: 200 })).toBe(25);
		expect(updatePercent({ downloaded: 200, total: 100 })).toBe(100); // clamped
		expect(updatePercent({ downloaded: -10, total: 100 })).toBe(0); // clamped
	});
});

describe('updateErrorKey', () => {
	test('maps every error to a message key', () => {
		expect(updateErrorKey(UpdateError.CheckFailed)).toBe('update.errorCheck');
		expect(updateErrorKey(UpdateError.NoAsset)).toBe('update.errorNoAsset');
		expect(updateErrorKey(UpdateError.DownloadFailed)).toBe('update.errorDownload');
		expect(updateErrorKey(UpdateError.RestartFailed)).toBe('update.errorRestart');
		expect(updateErrorKey(null)).toBe('update.errorCheck');
	});
});
