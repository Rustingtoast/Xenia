import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RestartMethod, canRestart, detectRestartMethod, triggerRestart } from './restart.js';

const tempDirs: string[] = [];

afterEach(() => {
	while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function tempAppDir(): string {
	const dir = mkdtempSync(join(tmpdir(), 'xenia-restart-test-'));
	tempDirs.push(dir);
	return dir;
}

describe('detectRestartMethod', () => {
	test('is manual without a systemd invocation or launchd agent', () => {
		// An explicit env keeps this deterministic on any platform: no INVOCATION_ID, no launchd.
		expect(detectRestartMethod(tempAppDir(), {})).toBe(RestartMethod.Manual);
	});

	test('exposes the three restart methods', () => {
		expect(String(RestartMethod.Systemd)).toBe('systemd');
		expect(String(RestartMethod.Launchd)).toBe('launchd');
		expect(String(RestartMethod.Manual)).toBe('manual');
	});
});

describe('canRestart', () => {
	test('requires the helper and settings for a manually started server', () => {
		const dir = tempAppDir();
		expect(canRestart(dir, {})).toBe(false);

		mkdirSync(join(dir, 'scripts'), { recursive: true });
		mkdirSync(join(dir, 'storage'), { recursive: true });
		writeFileSync(join(dir, 'scripts', 'restart.sh'), '#!/bin/sh\nexit 0\n');
		writeFileSync(join(dir, 'storage', 'server.env'), 'PORT=3000\n');

		expect(canRestart(dir, {})).toBe(true);
	});
});

describe('triggerRestart', () => {
	test('refuses when there is no restart helper or settings', async () => {
		const dir = tempAppDir();
		let caught: Error | null = null;
		try {
			await triggerRestart(dir, {});
		} catch (error) {
			caught = error as Error;
		}
		expect(caught).not.toBeNull();
		expect(caught!.message).toContain('No automatic start');
	});
});
