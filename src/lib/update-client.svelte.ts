// Browser-side update state (Svelte runes module). One shared snapshot feeds the navbar icon, the update
// dialog and the Settings "Updates" tab. The server owns the real state; this keeps it fresh by polling
// while a check/download runs and while waiting for a restart.
import { UpdateAction, UpdateError, UpdateState, type UpdateStatus } from './updates.js';

const POLL_MS = 250;
const RESTART_POLL_MS = 500;
const RESTART_TIMEOUT_MS = 60_000;

let status = $state<UpdateStatus | null>(null);
let watching = false;
let pollTimer: ReturnType<typeof setTimeout> | undefined;

/** The latest known update state, or null before the first status request. */
export function updateStatus(): UpdateStatus | null {
	return status;
}

function isBusy(state: UpdateState): boolean {
	return state === UpdateState.Checking || state === UpdateState.Downloading;
}

function schedulePoll(): void {
	clearTimeout(pollTimer);
	pollTimer = undefined;
	if (!watching || !status || !isBusy(status.state)) return;
	pollTimer = setTimeout(() => void refreshUpdates(), POLL_MS);
}

async function postAction(action: UpdateAction): Promise<Response | null> {
	try {
		return await fetch('/updates', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ action }),
			cache: 'no-store'
		});
	} catch {
		return null;
	}
}

export async function refreshUpdates(): Promise<void> {
	try {
		const response = await fetch('/updates', { cache: 'no-store' });
		if (!response.ok) return;
		const next = (await response.json()) as UpdateStatus;
		if (next && typeof next.state === 'string') {
			status = next;
			schedulePoll();
		}
	} catch {
		// The server may be restarting or offline; the next attempt will pick the state up.
	}
}

/** Starts watching the server's update state. Returns the cleanup for $effect / onDestroy. */
export function watchUpdates(): () => void {
	watching = true;
	void refreshUpdates();
	return () => {
		watching = false;
		clearTimeout(pollTimer);
		pollTimer = undefined;
	};
}

/** Forgets the client-side snapshot (on logout), so a different account never sees stale state. */
export function clearUpdates(): void {
	watching = false;
	clearTimeout(pollTimer);
	pollTimer = undefined;
	status = null;
}

export async function checkForUpdates(): Promise<void> {
	if (status && (status.state === UpdateState.Downloading || status.state === UpdateState.Restarting)) return;
	if (status) {
		status = { ...status, state: UpdateState.Checking, error: null };
		schedulePoll();
	}
	const response = await postAction(UpdateAction.Check);
	if (!response?.ok) {
		if (status) status = { ...status, state: UpdateState.Error, error: UpdateError.CheckFailed, progress: null };
		return;
	}
	status = (await response.json()) as UpdateStatus;
	schedulePoll();
}

export async function downloadUpdate(): Promise<void> {
	const response = await postAction(UpdateAction.Download);
	if (!response?.ok) {
		if (status) status = { ...status, state: UpdateState.Error, error: UpdateError.DownloadFailed, progress: null };
		return;
	}
	status = (await response.json()) as UpdateStatus;
	schedulePoll();
}

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Asks the server to swap in the downloaded build and restart, then reloads once the new process is up. */
export async function restartApp(): Promise<void> {
	if (status?.state === UpdateState.Restarting) return;
	const response = await postAction(UpdateAction.Restart);
	if (response?.status === 409) {
		// Another tab or request already moved the state on; show the current state instead of an error.
		await refreshUpdates();
		return;
	}
	if (!response?.ok) {
		if (status) status = { ...status, state: UpdateState.Error, error: UpdateError.RestartFailed };
		return;
	}
	const next = (await response.json()) as UpdateStatus;
	status = next;
	if (next.state !== UpdateState.Restarting) return; // e.g. cannot restart from this setup

	// Give the old process time to stop, then wait until a fresh server answers and reports a clean state.
	await wait(800);
	const deadline = Date.now() + RESTART_TIMEOUT_MS;
	while (Date.now() < deadline) {
		try {
			const up = await fetch('/up', { cache: 'no-store' });
			if (up.ok) {
				const stateResponse = await fetch('/updates', { cache: 'no-store' });
				if (stateResponse.ok) {
					const fresh = (await stateResponse.json()) as UpdateStatus;
					// The old process is still up if it reports that the restart failed: show the error.
					if (fresh.state === UpdateState.Error && fresh.error === UpdateError.RestartFailed) {
						status = fresh;
						return;
					}
					// A new process starts with a fresh state (Idle/UpToDate/...), not Restarting.
					if (fresh.state !== UpdateState.Restarting) {
						window.location.reload();
						return;
					}
				}
			}
		} catch {
			// Still restarting: the old process is gone and the new one isn't listening yet.
		}
		await wait(RESTART_POLL_MS);
	}
	if (status) status = { ...status, state: UpdateState.Error, error: UpdateError.RestartFailed };
}
