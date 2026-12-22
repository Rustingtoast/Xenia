import { error, json } from '@sveltejs/kit';
import { UpdateAction, UpdateError, UpdateState } from '#lib/updates.js';
import { canRestart, triggerRestart } from '#lib/server/restart.js';
import { appDirectory, getUpdater } from '#lib/server/updates.js';
import type { RequestHandler } from './$types';

const NO_STORE = { 'cache-control': 'no-store' };

// GET /updates          current update state (polled while checking/downloading)
// POST /updates         { action: "check" | "download" | "restart" }
export const GET: RequestHandler = ({ locals }) => {
	if (!locals.user) error(401, 'Not signed in');
	return json(getUpdater().status(), { headers: NO_STORE });
};

export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) error(401, 'Not signed in');
	const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
	const updater = getUpdater();

	switch (body?.action) {
		case UpdateAction.Check:
			return json(await updater.check(), { headers: NO_STORE });

		case UpdateAction.Download:
			return json(updater.download(), { headers: NO_STORE });

		case UpdateAction.Restart: {
			const status = updater.status();
			const canRetry = status.state === UpdateState.Error && status.error === UpdateError.RestartFailed;
			if (status.state !== UpdateState.Ready && !canRetry) {
				return json(status, { status: 409, headers: NO_STORE });
			}
			const appDir = appDirectory();
			if (!canRestart(appDir)) {
				return json(
					{ ...status, state: UpdateState.Error, error: UpdateError.RestartFailed },
					{ headers: NO_STORE }
				);
			}
			const marked = updater.markRestarting();
			if (!marked) return json(updater.status(), { status: 409, headers: NO_STORE });
			// Give the response a moment to reach the browser before the process is stopped.
			setTimeout(() => {
				triggerRestart(appDir).catch((reason) => {
					console.error('Restart failed:', reason);
					updater.restartFailed();
				});
			}, 250);
			return json(marked, { headers: NO_STORE });
		}

		default:
			error(400, 'Unknown update action');
	}
};
