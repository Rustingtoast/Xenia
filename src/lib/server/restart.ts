import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const SYSTEMD_SERVICE = 'xenia.service';
const LAUNCH_AGENT_LABEL = 'io.github.rustingtoast.xenia';

/** How this Xenia process was started, which decides how to restart it after an update. */
export enum RestartMethod {
	Systemd = 'systemd',
	Launchd = 'launchd',
	/** Started by hand with scripts/start.sh: a helper stops this process and starts a new one. */
	Manual = 'manual'
}

function xmlEscape(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function launchdNamesOurAgent(appDir: string): boolean {
	if (process.platform !== 'darwin') return false;
	const startScript = join(resolve(appDir), 'scripts', 'start.sh');
	const plist = join(homedir(), 'Library', 'LaunchAgents', `${LAUNCH_AGENT_LABEL}.plist`);
	try {
		if (!readFileSync(plist, 'utf8').includes(`<string>${xmlEscape(startScript)}</string>`)) return false;
	} catch {
		return false;
	}
	const uid = process.getuid?.();
	if (uid === undefined) return false;
	const check = Bun.spawnSync(['launchctl', 'print', `gui/${uid}/${LAUNCH_AGENT_LABEL}`], {
		stdout: 'ignore',
		stderr: 'ignore'
	});
	return check.exitCode === 0;
}

export function detectRestartMethod(
	appDir: string,
	env: Record<string, string | undefined> = process.env
): RestartMethod {
	// systemd user services set INVOCATION_ID for every process they start.
	if (process.platform === 'linux' && env.INVOCATION_ID && Bun.which('systemctl')) {
		return RestartMethod.Systemd;
	}
	if (process.platform === 'darwin') {
		if (env.XPC_SERVICE_NAME === LAUNCH_AGENT_LABEL || launchdNamesOurAgent(appDir)) {
			return RestartMethod.Launchd;
		}
	}
	return RestartMethod.Manual;
}

/** Whether an update can be applied here: manual restarts need the installed server's start script/settings. */
export function canRestart(appDir: string, env: Record<string, string | undefined> = process.env): boolean {
	const dir = resolve(appDir);
	const method = detectRestartMethod(dir, env);
	if (method !== RestartMethod.Manual) return true;
	return existsSync(join(dir, 'scripts', 'restart.sh')) && existsSync(join(dir, 'storage', 'server.env'));
}

/**
 * Restarts Xenia so scripts/start.sh swaps in the downloaded build. Called after the HTTP response has
 * been sent (the old process may be stopped right away).
 */
export async function triggerRestart(appDir: string, env: Record<string, string | undefined> = process.env): Promise<void> {
	const dir = resolve(appDir);
	const method = detectRestartMethod(dir, env);
	if (method === RestartMethod.Systemd) {
		const child = Bun.spawn(['systemctl', '--user', 'restart', '--no-block', SYSTEMD_SERVICE], {
			stdio: ['ignore', 'ignore', 'ignore']
		});
		if ((await child.exited) !== 0) throw new Error('systemctl could not restart xenia.');
		return;
	}
	if (method === RestartMethod.Launchd) {
		const uid = process.getuid?.();
		if (uid === undefined) throw new Error('Cannot determine the current user for launchctl.');
		const child = Bun.spawn(['launchctl', 'kickstart', '-k', `gui/${uid}/${LAUNCH_AGENT_LABEL}`], {
			stdio: ['ignore', 'ignore', 'ignore']
		});
		if ((await child.exited) !== 0) throw new Error('launchctl could not restart xenia.');
		return;
	}

	const helper = join(dir, 'scripts', 'restart.sh');
	if (!existsSync(helper) || !existsSync(join(dir, 'storage', 'server.env'))) {
		throw new Error('No automatic start is installed, so Xenia cannot restart itself here.');
	}
	const log = join(dir, 'storage', 'xenia.log');
	// nohup + background: the helper outlives this process, waits for it to exit, then runs start.sh.
	const child = Bun.spawn(
		['/bin/sh', '-c', 'nohup "$0" "$1" >> "$2" 2>&1 </dev/null &', helper, String(process.pid), log],
		{ stdio: ['ignore', 'ignore', 'ignore'] }
	);
	if ((await child.exited) !== 0) throw new Error('Could not start the restart helper.');
}
