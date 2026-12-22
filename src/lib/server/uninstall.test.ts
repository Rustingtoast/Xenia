import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(process.cwd(), 'scripts', 'uninstall.sh');
const tempHomes: string[] = [];

afterEach(() => {
	while (tempHomes.length > 0) rmSync(tempHomes.pop()!, { recursive: true, force: true });
});

function tempHome(): string {
	const home = mkdtempSync(join(tmpdir(), 'xenia-uninstall-test-'));
	tempHomes.push(home);
	return home;
}

function installFixture(home: string, name = 'xenia'): string {
	const app = join(home, name);
	mkdirSync(join(app, 'storage', 'backups'), { recursive: true });
	mkdirSync(join(app, 'storage', 'update'), { recursive: true });
	mkdirSync(join(app, 'build'), { recursive: true });
	mkdirSync(join(app, 'scripts'), { recursive: true });
	mkdirSync(join(app, '.git'), { recursive: true });
	writeFileSync(join(app, 'package.json'), '{"name":"xenia","version":"0.10.1"}\n');
	writeFileSync(join(app, 'storage', '.installed-by-get-sh'), '');
	writeFileSync(join(app, 'storage', 'xenia.sqlite3'), 'db data');
	writeFileSync(join(app, 'storage', 'server.env'), 'PORT=3000\n');
	writeFileSync(join(app, 'storage', 'backups', 'backup.sqlite3'), 'backup');
	writeFileSync(join(app, 'storage', 'xenia.log'), 'log');
	writeFileSync(join(app, 'storage', 'update', 'pending.json'), '{}');
	writeFileSync(join(app, 'build', 'index.js'), 'build');
	writeFileSync(join(app, '.git', 'HEAD'), 'ref');
	return app;
}

function runUninstall(home: string, args: string[]) {
	return Bun.spawnSync(['bash', SCRIPT, ...args], {
		env: { ...process.env, HOME: home },
		stdout: 'pipe',
		stderr: 'pipe'
	});
}

describe('uninstall.sh', () => {
	test('--keep-data removes the app but keeps accounts, contacts, settings and backups', () => {
		const home = tempHome();
		const app = installFixture(home);
		const plist = join(home, 'Library', 'LaunchAgents', 'io.github.rustingtoast.xenia.plist');
		mkdirSync(join(home, 'Library', 'LaunchAgents'), { recursive: true });
		writeFileSync(plist, 'plist');

		const result = runUninstall(home, ['--keep-data', '--dir', app]);
		expect(result.exitCode).toBe(0);
		expect(existsSync(plist)).toBe(false);
		expect(existsSync(join(app, 'package.json'))).toBe(false);
		expect(existsSync(join(app, 'build'))).toBe(false);
		expect(existsSync(join(app, '.git'))).toBe(false);
		expect(existsSync(join(app, 'storage', 'xenia.sqlite3'))).toBe(true);
		expect(readFileSync(join(app, 'storage', 'xenia.sqlite3'), 'utf8')).toBe('db data');
		expect(readFileSync(join(app, 'storage', 'server.env'), 'utf8')).toBe('PORT=3000\n');
		expect(existsSync(join(app, 'storage', 'backups', 'backup.sqlite3'))).toBe(true);
		expect(existsSync(join(app, 'storage', '.installed-by-get-sh'))).toBe(true);
		expect(existsSync(join(app, 'storage', 'update'))).toBe(false);
		expect(existsSync(join(app, 'storage', 'xenia.log'))).toBe(false);
	});

	test('--delete-data removes the whole install and the remembered folder', () => {
		const home = tempHome();
		const app = installFixture(home);
		mkdirSync(join(home, '.config', 'xenia'), { recursive: true });
		writeFileSync(join(home, '.config', 'xenia', 'install-dir'), `${app}\n`);

		const result = runUninstall(home, ['--delete-data']);
		expect(result.exitCode).toBe(0);
		expect(existsSync(app)).toBe(false);
		expect(existsSync(join(home, '.config', 'xenia', 'install-dir'))).toBe(false);
	});

	test('refuses to delete a folder that does not look like a Xenia install', () => {
		const home = tempHome();
		const other = join(home, 'not-xenia');
		mkdirSync(other, { recursive: true });
		writeFileSync(join(other, 'important.txt'), 'keep me');

		const result = runUninstall(home, ['--delete-data', '--dir', other]);
		expect(result.exitCode).not.toBe(0);
		expect(result.stderr.toString()).toContain('not a Xenia installation');
		expect(readFileSync(join(other, 'important.txt'), 'utf8')).toBe('keep me');
	});

	test('reports when there is nothing installed', () => {
		const home = tempHome();
		const result = runUninstall(home, ['--keep-data', '--dir', join(home, 'missing')]);
		expect(result.exitCode).toBe(0);
		expect(result.stdout.toString()).toContain('No Xenia installation found');
	});

	test('rejects conflicting data options', () => {
		const home = tempHome();
		const result = runUninstall(home, ['--keep-data', '--delete-data']);
		expect(result.exitCode).not.toBe(0);
		expect(result.stderr.toString()).toContain("can't be combined");
	});
});
