// Database commands: bun scripts/db.ts migrate | seed | reset | test-data   (see package.json "db:*" scripts)
//
// migrate    create the database if needed and apply new migrations (safe to rerun)
// seed       add the sample contacts to the dev database (skips ones that already exist)
// reset      DELETE the dev database file, recreate it and seed it
// test-data  add the demo account and sample contacts to any database (see below)
//
// seed and reset only ever touch the default dev database, never one chosen with DATABASE_PATH
// (that is how production and the e2e tests point at their own files). test-data can target any
// DATABASE_PATH, but refuses to touch a non-dev database unless you pass --force.
import { existsSync, rmSync } from 'node:fs';
import {
	DEMO_EMAIL,
	DEMO_PASSWORD,
	loadTestData
} from '../src/lib/server/test-data.ts';
import { DEVELOPMENT_DATABASE_PATH, databasePath, openDatabase } from '../src/lib/server/db.ts';

const path = databasePath();
const command = process.argv[2];

function onlyOnDevelopmentDatabase(what: string) {
	if (path !== DEVELOPMENT_DATABASE_PATH) {
		console.error(`Refusing to ${what} in ${path}: only the dev database (${DEVELOPMENT_DATABASE_PATH}) is allowed.`);
		process.exit(1);
	}
}

async function seed() {
	onlyOnDevelopmentDatabase('load sample contacts');
	const db = openDatabase(path);

	const result = await loadTestData(db, DEMO_EMAIL, DEMO_PASSWORD);
	console.log(`Seeded sample contacts: ${result.added} new, ${result.total} total (${path}).`);
	console.log(`Demo account: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
}

// test-data flags: --email <e>, --password <p>, --force (or --yes). Values passed on the command line
// win over DEMO_EMAIL / DEMO_PASSWORD, which win over the defaults.
function parseOptions(args: string[]): { email?: string; password?: string; force: boolean } {
	const options: { email?: string; password?: string; force: boolean } = { force: false };
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--force' || arg === '--yes' || arg === '-f' || arg === '-y') {
			options.force = true;
		} else if (arg === '--email' || arg === '-e') {
			options.email = args[++i];
		} else if (arg === '--password' || arg === '-p') {
			options.password = args[++i];
		} else if (arg.startsWith('--email=')) {
			options.email = arg.slice('--email='.length);
		} else if (arg.startsWith('--password=')) {
			options.password = arg.slice('--password='.length);
		}
	}
	return options;
}

async function testData(email: string, password: string, force: boolean) {
	if (path !== DEVELOPMENT_DATABASE_PATH && !force) {
		console.error(
			`Refusing to load test data into ${path}: it is not the dev database (${DEVELOPMENT_DATABASE_PATH}).\n` +
				'This would add a demo account and sample contacts to a real phone book.\n' +
				'Re-run with --force if you really want that.'
		);
		process.exit(1);
	}
	const db = openDatabase(path);
	const result = await loadTestData(db, email, password);

	if (result.created) {
		console.log(`Demo account created: ${result.user.email} / ${password}`);
	} else {
		console.log(`Demo account already existed (password unchanged): ${result.user.email}`);
	}
	console.log(`Sample contacts: ${result.added} new, ${result.total} total (${path}).`);
}

switch (command) {
	case 'migrate': {
		const created = !existsSync(path);
		const db = openDatabase(path); // opening runs migrations; this reports on them
		const versions = db.query<{ version: number }, []>('SELECT version FROM schema_migrations').all();
		console.log(`${created ? 'Created' : 'Migrated'} ${path} (schema version ${versions.at(-1)?.version ?? 0}).`);
		break;
	}
	case 'seed':
		await seed();
		break;
	case 'reset':
		onlyOnDevelopmentDatabase('delete the database');
		for (const file of [path, `${path}-wal`, `${path}-shm`]) rmSync(file, { force: true });
		console.log(`Deleted ${path}.`);
		await seed();
		break;
	case 'test-data': {
		const options = parseOptions(process.argv.slice(3));
		const email = options.email ?? process.env.DEMO_EMAIL ?? DEMO_EMAIL;
		const password = options.password ?? process.env.DEMO_PASSWORD ?? DEMO_PASSWORD;
		await testData(email, password, options.force);
		break;
	}
	default:
		console.error('Usage: bun scripts/db.ts migrate | seed | reset | test-data [--email <e>] [--password <p>] [--force]');
		process.exit(1);
}
