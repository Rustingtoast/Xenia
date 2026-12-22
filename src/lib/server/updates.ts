import { dev, version } from '$app/env';
import { createUpdater, type Updater } from './updater.js';

/** The folder the installed server runs from (scripts/start.sh sets XENIA_APP_DIR; tests and manual runs use cwd). */
export function appDirectory(): string {
	return process.env.XENIA_APP_DIR || process.cwd();
}

let updater: Updater | undefined;

/** The process-wide updater. In development it is unsupported; the installed server can update itself. */
export function getUpdater(): Updater {
	updater ??= createUpdater({
		appDir: appDirectory(),
		currentVersion: version,
		supported: !dev,
		releasesUrl: process.env.XENIA_RELEASES_URL || undefined
	});
	return updater;
}
