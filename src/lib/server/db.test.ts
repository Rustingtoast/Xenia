import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEVELOPMENT_DATABASE_PATH, databasePath, getDb, openDatabase } from './db.js';

const tempDirs: string[] = [];

afterEach(() => {
	while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), 'xenia-db-test-'));
	tempDirs.push(dir);
	return dir;
}

test('databasePath defaults to the dev database and honors DATABASE_PATH', () => {
	const previous = process.env.DATABASE_PATH;
	delete process.env.DATABASE_PATH;
	try {
		expect(databasePath()).toBe(DEVELOPMENT_DATABASE_PATH);
		process.env.DATABASE_PATH = '/tmp/custom.sqlite3';
		expect(databasePath()).toBe('/tmp/custom.sqlite3');
	} finally {
		if (previous === undefined) delete process.env.DATABASE_PATH;
		else process.env.DATABASE_PATH = previous;
	}
});

test('openDatabase creates the parent directories and migrates a file database', () => {
	const path = join(tempDir(), 'nested', 'xenia.sqlite3');
	const db = openDatabase(path);
	const versions = db
		.query<{ version: number }, []>('SELECT version FROM schema_migrations ORDER BY version')
		.all()
		.map((row) => row.version);
	expect(versions).toEqual([1, 2, 3, 4, 5, 6]);
	expect(existsSync(path)).toBe(true);
	db.close();
});

test('getDb opens the configured database once and caches the connection', () => {
	const dir = tempDir();
	const path = join(dir, 'xenia.sqlite3');
	const previous = process.env.DATABASE_PATH;
	process.env.DATABASE_PATH = path;
	try {
		const first = getDb();
		expect(getDb()).toBe(first);
		expect(existsSync(path)).toBe(true);
	} finally {
		if (previous === undefined) delete process.env.DATABASE_PATH;
		else process.env.DATABASE_PATH = previous;
	}
});
