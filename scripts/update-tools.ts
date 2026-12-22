// Helper shipped inside a release archive next to build/, used by scripts/start.sh when it applies a
// downloaded in-app update:
//
//   update-tools.js backup <source.sqlite3> <backup.sqlite3>   consistent copy before migrating
//   update-tools.js migrate                                    apply the new version's migrations
//
// It is bundled from the NEW source by the release workflow, so migrations run with the new code even
// while the old build is still in place.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { Database } from 'bun:sqlite';
import { databasePath, openDatabase } from '../src/lib/server/db.ts';

const [command, ...args] = process.argv.slice(2);

function fail(message: string): never {
	console.error(message);
	process.exit(1);
}

switch (command) {
	case 'migrate': {
		openDatabase(databasePath());
		break;
	}
	case 'backup': {
		const source = args[0] ?? databasePath();
		const destination = args[1];
		if (!destination) fail('Usage: update-tools.js backup <source.sqlite3> <backup.sqlite3>');
		if (!existsSync(source)) {
			console.log(`No database at ${source}; nothing to back up.`);
			break;
		}
		mkdirSync(dirname(destination), { recursive: true });
		rmSync(destination, { force: true });
		const db = new Database(source, { create: false, strict: true });
		try {
			db.run('PRAGMA busy_timeout = 5000');
			// VACUUM INTO writes a clean, consistent copy (including anything still in the WAL).
			db.run(`VACUUM INTO '${destination.replace(/'/g, "''")}'`);
		} finally {
			db.close();
		}
		console.log(`Database backed up to ${destination}`);
		break;
	}
	default:
		fail('Usage: update-tools.js migrate | backup <source.sqlite3> <backup.sqlite3>');
}
