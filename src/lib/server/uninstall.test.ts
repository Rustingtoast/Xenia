import { afterEach, describe, expect, test } from 'bun:test';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(process.cwd(), 'scripts', 'uninstall.sh');
const GET_SCRIPT = join(process.cwd(), 'scripts', 'get.sh');
const tempHomes: string[] = [];

afterEach(() => {
	while (tempHomes.length > 0) rmSync(tempHomes.pop()!, { recursive: true, force: true });
});

function tempHome(): string {
	const home = mkdtempSync(join(tmpdir(), 'xenia-uninstall-test-'));
	tempHomes.push(home);
	return home;
}

function executable(path: string, content: string): void {
	writeFileSync(path, content);
	chmodSync(path, 0o755);
}

/** Stubs the platform/service tools so tests never touch a real systemd/launchctl service. */
function fakeBin(home: string, platform: 'Linux' | 'Darwin'): string {
	const bin = join(home, 'fake-bin');
	mkdirSync(bin, { recursive: true });
	executable(join(bin, 'uname'), `#!/usr/bin/env bash\nprintf '%s\\n' '${platform}'\n`);
	executable(join(bin, 'launchctl'), '#!/usr/bin/env bash\nif [ "${1:-}" = print ]; then exit 1; fi\nexit 0\n');
	executable(join(bin, 'systemctl'), '#!/usr/bin/env bash\nexit 0\n');
	executable(join(bin, 'curl'), '#!/usr/bin/env bash\nexit "${FAKE_CURL_EXIT:-1}"\n');
	return bin;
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

function systemdUnit(home: string, startScript: string): string {
	const unit = join(home, '.config', 'systemd', 'user', 'xenia.service');
	mkdirSync(join(unit, '..'), { recursive: true });
	writeFileSync(unit, `[Service]\nExecStart="${startScript}"\n`);
	return unit;
}

function launchAgent(home: string, startScript: string): string {
	const plist = join(home, 'Library', 'LaunchAgents', 'io.github.rustingtoast.xenia.plist');
	mkdirSync(join(plist, '..'), { recursive: true });
	writeFileSync(plist, `<plist><array><string>${startScript}</string></array></plist>\n`);
	return plist;
}

function runUninstall(
	home: string,
	args: string[],
	options: { platform?: 'Linux' | 'Darwin'; fakeCurlExit?: number } = {}
) {
	const bin = fakeBin(home, options.platform ?? 'Linux');
	return Bun.spawnSync(['bash', SCRIPT, ...args], {
		env: {
			...process.env,
			HOME: home,
			PATH: `${bin}:${process.env.PATH}`,
			FAKE_CURL_EXIT: String(options.fakeCurlExit ?? 1)
		},
		stdout: 'pipe',
		stderr: 'pipe'
	});
}

describe('uninstall.sh', () => {
	test('--keep-data removes the app but keeps accounts, contacts, settings and backups', () => {
		const home = tempHome();
		const app = installFixture(home);
		const unit = systemdUnit(home, join(app, 'scripts', 'start.sh'));

		const result = runUninstall(home, ['--keep-data', '--dir', app], { platform: 'Linux' });
		expect(result.exitCode).toBe(0);
		expect(existsSync(unit)).toBe(false);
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
		expect(statSync(join(app, 'storage')).mode & 0o777).toBe(0o700);
		expect(readdirSync(home).filter((name) => name.includes('.storage.'))).toEqual([]);
	});

	test('removes a macOS launch agent on the Darwin branch', () => {
		const home = tempHome();
		const app = installFixture(home);
		const plist = launchAgent(home, join(app, 'scripts', 'start.sh'));

		const result = runUninstall(home, ['--keep-data', '--dir', app], { platform: 'Darwin' });
		expect(result.exitCode).toBe(0);
		expect(existsSync(plist)).toBe(false);
		expect(existsSync(join(app, 'storage', 'xenia.sqlite3'))).toBe(true);
	});

	test('deletes everything with --delete-data', () => {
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

	test('refuses to delete a development git clone without the installer marker', () => {
		const home = tempHome();
		const clone = join(home, 'clone');
		mkdirSync(join(clone, 'storage'), { recursive: true });
		mkdirSync(join(clone, '.git'), { recursive: true });
		writeFileSync(join(clone, 'package.json'), '{"name":"xenia"}\n');
		writeFileSync(join(clone, 'src-file.txt'), 'uncommitted work');
		writeFileSync(join(clone, 'storage', 'xenia.sqlite3'), 'dev data');

		for (const flag of ['--keep-data', '--delete-data']) {
			const result = runUninstall(home, [flag, '--dir', clone]);
			expect(result.exitCode).not.toBe(0);
			expect(result.stderr.toString()).toContain('development clone');
			expect(existsSync(join(clone, 'src-file.txt'))).toBe(true);
			expect(existsSync(join(clone, '.git'))).toBe(true);
			expect(existsSync(join(clone, 'storage', 'xenia.sqlite3'))).toBe(true);
		}
	});

	test('follows a symlinked install folder and removes the real folder and link on delete', () => {
		const home = tempHome();
		const real = installFixture(home, 'apps/xenia-real');
		const link = join(home, 'xenia');
		symlinkSync(real, link);

		const result = runUninstall(home, ['--delete-data', '--dir', link]);
		expect(result.exitCode).toBe(0);
		expect(existsSync(real)).toBe(false);
		expect(existsSync(link)).toBe(false); // the dangling link is removed too
	});

	test('leaves an autostart that belongs to another Xenia folder untouched', () => {
		const home = tempHome();
		const app = installFixture(home);
		const unit = systemdUnit(home, '/some/other/xenia/scripts/start.sh');

		const result = runUninstall(home, ['--delete-data', '--dir', app], { platform: 'Linux' });
		expect(result.exitCode).toBe(0);
		expect(result.stdout.toString()).toContain('belongs to another Xenia folder');
		expect(existsSync(unit)).toBe(true);
		expect(existsSync(app)).toBe(false);
	});

	test('refuses to delete while a manually started Xenia still answers', () => {
		const home = tempHome();
		const app = installFixture(home);
		writeFileSync(join(app, 'storage', 'server.env'), 'PORT=3999\n');

		const result = runUninstall(home, ['--delete-data', '--dir', app], { fakeCurlExit: 0 });
		expect(result.exitCode).not.toBe(0);
		expect(result.stderr.toString()).toContain('still running');
		expect(result.stderr.toString()).toContain('3999');
		expect(existsSync(join(app, 'storage', 'xenia.sqlite3'))).toBe(true);
		expect(existsSync(join(app, 'package.json'))).toBe(true);
	});

	test('refuses / and the home folder as targets', () => {
		const home = tempHome();
		mkdirSync(join(home, 'storage'), { recursive: true });
		writeFileSync(join(home, 'storage', '.installed-by-get-sh'), '');
		writeFileSync(join(home, 'keep.txt'), 'keep me');

		const root = runUninstall(home, ['--delete-data', '--dir', '/']);
		expect(root.exitCode).not.toBe(0);
		expect(root.stderr.toString()).toContain('Refusing to remove');

		const homeResult = runUninstall(home, ['--delete-data', '--dir', home]);
		expect(homeResult.exitCode).not.toBe(0);
		expect(homeResult.stderr.toString()).toContain('home folder');
		expect(readFileSync(join(home, 'keep.txt'), 'utf8')).toBe('keep me');
	});

	test('warns and leaves a database outside the install folder on clean uninstall', () => {
		const home = tempHome();
		const app = installFixture(home);
		const externalDb = join(home, 'elsewhere.sqlite3');
		writeFileSync(externalDb, 'external db');
		writeFileSync(join(app, 'storage', 'server.env'), `DATABASE_PATH=${externalDb}\n`);

		const result = runUninstall(home, ['--delete-data', '--dir', app]);
		expect(result.exitCode).toBe(0);
		expect(result.stdout.toString()).toContain('outside');
		expect(result.stdout.toString()).toContain(externalDb);
		expect(existsSync(externalDb)).toBe(true);
		expect(readFileSync(externalDb, 'utf8')).toBe('external db');
		expect(existsSync(app)).toBe(false);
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

describe('get.sh after a keep-data uninstall', () => {
	test('clones a fresh app around the preserved storage and runs the installer', () => {
		const home = tempHome();
		const app = join(home, 'xenia');
		mkdirSync(join(app, 'storage', 'backups'), { recursive: true });
		writeFileSync(join(app, 'storage', '.installed-by-get-sh'), '');
		writeFileSync(join(app, 'storage', 'xenia.sqlite3'), 'db data');
		writeFileSync(join(app, 'storage', 'server.env'), 'PORT=3000\n');

		// Fake git: "clone" creates a checkout whose installer verifies the restored data is present.
		const bin = join(home, 'get-bin');
		mkdirSync(bin, { recursive: true });
		executable(
			join(bin, 'git'),
			[
				'#!/usr/bin/env bash',
				'for last in "$@"; do :; done',
				'dest="$last"',
				'mkdir -p "$dest/scripts"',
				`cat > "$dest/scripts/install.sh" <<'INSTALL'`,
				'#!/usr/bin/env bash',
				'root="$(cd "$(dirname "$0")/.." && pwd)"',
				'[ -f "$root/storage/xenia.sqlite3" ] || { echo "missing data" >&2; exit 42; }',
				'echo ran > "$root/storage/install-ran"',
				'INSTALL',
				'chmod +x "$dest/scripts/install.sh"',
				'exit 0'
			].join('\n')
		);

		const result = Bun.spawnSync(['bash', GET_SCRIPT, '--dir', app, '--branch', 'main'], {
			env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, XENIA_REPO: 'https://example.test/xenia.git' },
			stdout: 'pipe',
			stderr: 'pipe'
		});
		expect(result.stderr.toString()).toBe('');
		expect(result.exitCode).toBe(0);
		expect(readFileSync(join(app, 'storage', 'xenia.sqlite3'), 'utf8')).toBe('db data');
		expect(readFileSync(join(app, 'storage', 'server.env'), 'utf8')).toBe('PORT=3000\n');
		expect(existsSync(join(app, 'storage', 'backups'))).toBe(true);
		expect(existsSync(join(app, 'storage', '.installed-by-get-sh'))).toBe(true);
		expect(readFileSync(join(app, 'storage', 'install-ran'), 'utf8')).toBe('ran\n');
		expect(existsSync(join(app, 'scripts', 'install.sh'))).toBe(true);
		expect(readFileSync(join(home, '.config', 'xenia', 'install-dir'), 'utf8')).toBe(`${app}\n`);
	});
});
