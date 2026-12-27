import { afterEach, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The helper bundled into release archives, exercised as the CLI it ships as.
const SCRIPT = join(process.cwd(), 'scripts', 'update-tools.ts');

const tempDirs: string[] = [];

afterEach(() => {
	while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), 'xenia-update-tools-test-'));
	tempDirs.push(dir);
	return dir;
}

function run(args: string[]): { exitCode: number; stdout: string; stderr: string } {
	const result = Bun.spawnSync([process.execPath, SCRIPT, ...args], { stdout: 'pipe', stderr: 'pipe' });
	return { exitCode: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

test('backup copies the database into a clean backup file', () => {
	const dir = tempDir();
	const source = join(dir, 'source.sqlite3');
	const destination = join(dir, 'backups', 'backup.sqlite3');

	const db = new Database(source, { strict: true });
	db.run('CREATE TABLE contacts (id INTEGER PRIMARY KEY, name TEXT)');
	db.run("INSERT INTO contacts (name) VALUES ('Zurich')");
	db.close();

	const result = run(['backup', source, destination]);
	expect(result.exitCode).toBe(0);
	expect(result.stdout).toContain('Database backed up to');

	const copy = new Database(destination, { strict: true });
	expect(copy.query<{ name: string }, []>('SELECT name FROM contacts').get()).toEqual({ name: 'Zurich' });
	copy.close();
});

test('backup reports when there is no database to back up', () => {
	const dir = tempDir();
	const destination = join(dir, 'backups', 'backup.sqlite3');
	const result = run(['backup', join(dir, 'missing.sqlite3'), destination]);
	expect(result.exitCode).toBe(0);
	expect(result.stdout).toContain('No database at');
	expect(existsSync(destination)).toBe(false);
});

test('unknown commands and missing arguments fail with usage', () => {
	expect(run([]).exitCode).toBe(1);
	expect(run([]).stderr).toContain('Usage');
	expect(run(['frobnicate']).exitCode).toBe(1);
	expect(run(['backup']).exitCode).toBe(1); // missing the destination
});
