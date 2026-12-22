// Update state shared by the server (the updater) and the browser (navbar icon, dialog, Settings).
// The server owns the state machine; the browser only reads it and asks for the next step.
import type { MessageKey } from './i18n/index.js';

/** Where the updater is in its lifecycle. */
export enum UpdateState {
	/** Nothing checked yet in this server run. */
	Idle = 'idle',
	Checking = 'checking',
	UpToDate = 'up-to-date',
	/** A newer release exists, waiting for the user to start the download. */
	Available = 'available',
	Downloading = 'downloading',
	/** Downloaded, extracted and waiting for the restart that swaps it in. */
	Ready = 'ready',
	Restarting = 'restarting',
	Error = 'error',
	/** Running in development, where the server-side updater isn't available. */
	Unsupported = 'unsupported'
}

export enum UpdateError {
	CheckFailed = 'check-failed',
	NoAsset = 'no-asset',
	DownloadFailed = 'download-failed',
	RestartFailed = 'restart-failed'
}

export enum UpdateAction {
	Check = 'check',
	Download = 'download',
	Restart = 'restart'
}

export type UpdateRelease = {
	/** The release tag, e.g. "v1.2.0". */
	version: string;
	/** Release notes from GitHub (plain text). */
	notes: string;
	/** Release page URL. */
	url: string;
	assetName: string;
	assetUrl: string;
	/** Size in bytes, if GitHub reports it (used for the progress bar until headers arrive). */
	assetSize: number;
	/** "sha256:<hex>" if the release asset has a GitHub digest. */
	digest?: string;
};

export type UpdateProgress = {
	downloaded: number;
	total: number;
};

export type UpdateStatus = {
	currentVersion: string;
	state: UpdateState;
	release: UpdateRelease | null;
	progress: UpdateProgress | null;
	error: UpdateError | null;
};

/** Download percentage (0–100), or null when the size isn't known yet. */
export function updatePercent(progress: UpdateProgress | null): number | null {
	if (!progress || progress.total <= 0) return null;
	return Math.min(100, Math.max(0, Math.round((progress.downloaded / progress.total) * 100)));
}

/** "1.2.0" → "v1.2.0", "v1.2.0" stays as it is. */
export function displayVersion(version: string): string {
	const trimmed = version.trim();
	if (!trimmed) return '';
	return trimmed.startsWith('v') || trimmed.startsWith('V') ? trimmed : `v${trimmed}`;
}

function normalizeVersion(version: string): string {
	return version.trim().replace(/^v/i, '');
}

type ParsedVersion = { main: number[]; prerelease: string[] };

function parseVersion(version: string): ParsedVersion | null {
	// Build metadata (+3.gabc) doesn't change precedence: 0.10.0+3.gabc is the same release as 0.10.0.
	const clean = normalizeVersion(version).split('+')[0];
	const [core, ...pre] = clean.split('-');
	if (!/^\d+(\.\d+)*$/.test(core)) return null;
	return {
		main: core.split('.').map(Number),
		prerelease: pre.length > 0 ? pre.join('-').split('.') : []
	};
}

function comparePrerelease(a: string[], b: string[]): number {
	// A release without prerelease comes after prereleases of the same version (1.0.0 > 1.0.0-rc.1).
	if (a.length === 0 && b.length === 0) return 0;
	if (a.length === 0) return 1;
	if (b.length === 0) return -1;
	for (let i = 0; i < Math.max(a.length, b.length); i++) {
		if (a[i] === undefined) return -1;
		if (b[i] === undefined) return 1;
		const an = /^\d+$/.test(a[i]) ? Number(a[i]) : null;
		const bn = /^\d+$/.test(b[i]) ? Number(b[i]) : null;
		if (an !== null && bn !== null) {
			if (an !== bn) return an - bn;
		} else if (an !== null) return -1; // numeric identifiers sort before alphanumeric ones
		else if (bn !== null) return 1;
		else if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
	}
	return 0;
}

/** Compares two version strings, or null if they aren't numeric versions (e.g. a commit hash). */
export function compareVersions(a: string, b: string): number | null {
	const pa = parseVersion(a);
	const pb = parseVersion(b);
	if (!pa || !pb) {
		return normalizeVersion(a) === normalizeVersion(b) ? 0 : null;
	}
	for (let i = 0; i < Math.max(pa.main.length, pb.main.length); i++) {
		const diff = (pa.main[i] ?? 0) - (pb.main[i] ?? 0);
		if (diff !== 0) return diff < 0 ? -1 : 1;
	}
	return comparePrerelease(pa.prerelease, pb.prerelease);
}

/** Whether `latest` is a newer version than `current` (leading "v" is ignored). */
export function isNewerVersion(latest: string, current: string): boolean {
	const comparison = compareVersions(latest, current);
	if (comparison !== null) return comparison > 0;
	return normalizeVersion(latest) !== normalizeVersion(current);
}

export function updateErrorKey(error: UpdateError | null): MessageKey {
	switch (error) {
		case UpdateError.NoAsset:
			return 'update.errorNoAsset';
		case UpdateError.DownloadFailed:
			return 'update.errorDownload';
		case UpdateError.RestartFailed:
			return 'update.errorRestart';
		case UpdateError.CheckFailed:
		default:
			return 'update.errorCheck';
	}
}
