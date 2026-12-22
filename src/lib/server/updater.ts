import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
	UpdateError,
	UpdateState,
	isNewerVersion,
	type UpdateProgress,
	type UpdateRelease,
	type UpdateStatus
} from '../updates.js';

export const DEFAULT_RELEASES_URL = 'https://api.github.com/repos/Rustingtoast/Xenia/releases/latest';

export type UpdaterOptions = {
	/** The app folder (the installed server folder, or the repository in tests). */
	appDir: string;
	/** The version this build was made from, e.g. "v1.2.0". */
	currentVersion: string;
	/** False in development: checking/downloading only makes sense for the installed server. */
	supported?: boolean;
	/** Override for tests or forks; defaults to the repository's GitHub "latest release" endpoint. */
	releasesUrl?: string;
	fetch?: typeof fetch;
};

export type Updater = {
	status(): UpdateStatus;
	/** Checks GitHub for a newer release. Never rejects: failures end up as state Error. */
	check(): Promise<UpdateStatus>;
	/** Starts downloading/extracting the available release in the background; progress shows in status(). */
	download(): UpdateStatus;
	/** Marks a ready update as restarting. Returns null when there is nothing ready to apply. */
	markRestarting(): UpdateStatus | null;
	/** Puts a failed restart back into the retryable error state (the update files are still ready). */
	restartFailed(): UpdateStatus;
};

type GitHubAsset = {
	name?: unknown;
	browser_download_url?: unknown;
	size?: unknown;
	digest?: unknown;
};

type GitHubRelease = {
	tag_name?: unknown;
	body?: unknown;
	html_url?: unknown;
	draft?: unknown;
	prerelease?: unknown;
	assets?: unknown;
};

type PendingUpdate = { release: UpdateRelease };

const MAX_NOTES_LENGTH = 20_000;
const CHECK_TIMEOUT_MS = 15_000;
// Abort only when the stream stops moving, not after a fixed total time: a big release on a slow link
// still finishes, while a stalled connection fails.
const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000;

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function validTag(tag: unknown): tag is string {
	return typeof tag === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(tag) && tag.length <= 100;
}

function validRelease(value: unknown): value is UpdateRelease {
	if (!value || typeof value !== 'object') return false;
	const release = value as Partial<UpdateRelease>;
	return (
		typeof release.version === 'string' &&
		validTag(release.version) &&
		typeof release.notes === 'string' &&
		typeof release.url === 'string' &&
		typeof release.assetName === 'string' &&
		typeof release.assetUrl === 'string' &&
		typeof release.assetSize === 'number' &&
		(release.digest === undefined || typeof release.digest === 'string')
	);
}

function readJson(path: string): unknown {
	try {
		return JSON.parse(readFileSync(path, 'utf8'));
	} catch {
		return null;
	}
}

/** Extracts a release tarball containing only `build/` and `update-tools.js`, refusing anything else. */
function extractReleaseArchive(archivePath: string, stagingDir: string): void {
	rmSync(stagingDir, { recursive: true, force: true });
	const listing = Bun.spawnSync(['tar', '-tzf', archivePath], { stdout: 'pipe', stderr: 'pipe' });
	if (listing.exitCode !== 0) {
		throw new Error(`Couldn't read the update archive: ${listing.stderr.toString().trim()}`);
	}
	const entries = listing.stdout
		.toString()
		.split(/\r?\n/)
		.filter(Boolean)
		.map((entry) => entry.replace(/^\.\//, ''));
	if (entries.length === 0) throw new Error('The update archive is empty.');
	for (const entry of entries) {
		const safeName = entry === 'build' || entry.startsWith('build/') || entry === 'update-tools.js';
		if (!safeName || entry.startsWith('/') || entry.split('/').includes('..') || entry.includes('\\')) {
			throw new Error(`The update archive contains an unexpected file: ${entry}`);
		}
	}
	// The name list doesn't show entry types: reject symlinks, hard links, devices, etc. Only regular
	// files and directories belong in the archive.
	const detailed = Bun.spawnSync(['tar', '-tvzf', archivePath], { stdout: 'pipe', stderr: 'pipe' });
	if (detailed.exitCode !== 0) {
		throw new Error(`Couldn't inspect the update archive: ${detailed.stderr.toString().trim()}`);
	}
	const typeLines = detailed.stdout.toString().split(/\r?\n/).filter(Boolean);
	if (typeLines.length !== entries.length) throw new Error('The update archive listing is inconsistent.');
	for (const line of typeLines) {
		const type = line[0];
		if (type !== '-' && type !== 'd') {
			throw new Error('The update archive contains a link or special file.');
		}
	}
	mkdirSync(stagingDir, { recursive: true });
	const extraction = Bun.spawnSync(['tar', '-xzf', archivePath, '-C', stagingDir], { stdout: 'pipe', stderr: 'pipe' });
	if (extraction.exitCode !== 0) {
		throw new Error(`Couldn't extract the update archive: ${extraction.stderr.toString().trim()}`);
	}
	if (!existsSync(join(stagingDir, 'build', 'index.js')) || !existsSync(join(stagingDir, 'update-tools.js'))) {
		throw new Error('The update archive is missing files the updater needs.');
	}
}

export function createUpdater(options: UpdaterOptions): Updater {
	const appDir = resolve(options.appDir);
	const updateDir = join(appDir, 'storage', 'update');
	const readyDir = join(updateDir, 'ready');
	const stagingDir = join(updateDir, 'staging');
	const archivePath = join(updateDir, 'download.tar.gz');
	const pendingPath = join(updateDir, 'pending.json');
	const releasesUrl = options.releasesUrl ?? DEFAULT_RELEASES_URL;
	const fetchImpl = options.fetch ?? fetch;
	const supported = options.supported ?? true;

	let current: UpdateStatus = {
		currentVersion: options.currentVersion,
		state: supported ? UpdateState.Idle : UpdateState.Unsupported,
		release: null,
		progress: null,
		error: null
	};
	let checkInFlight: Promise<UpdateStatus> | undefined;
	let downloadInFlight: Promise<void> | undefined;

	function snapshot(): UpdateStatus {
		return {
			...current,
			release: current.release ? { ...current.release } : null,
			progress: current.progress ? { ...current.progress } : null
		};
	}

	function remove(path: string): void {
		rmSync(path, { recursive: true, force: true });
	}

	function clearStaged(): void {
		remove(readyDir);
		remove(stagingDir);
		remove(archivePath);
		remove(pendingPath);
	}

	function hasReadyFiles(): boolean {
		return existsSync(join(readyDir, 'build', 'index.js')) && existsSync(join(readyDir, 'update-tools.js'));
	}

	function writePending(release: UpdateRelease): void {
		mkdirSync(updateDir, { recursive: true });
		const temporary = `${pendingPath}.tmp`;
		writeFileSync(temporary, JSON.stringify({ release } satisfies PendingUpdate), { mode: 0o600 });
		renameSync(temporary, pendingPath);
	}

	function restorePending(): void {
		if (!supported) {
			clearStaged();
			return;
		}
		// An interrupted download is never applied; only a complete ready folder with its metadata counts.
		remove(stagingDir);
		remove(archivePath);
		const pending = readJson(pendingPath) as Partial<PendingUpdate> | null;
		const release = pending?.release;
		if (validRelease(release) && hasReadyFiles() && isNewerVersion(release.version, options.currentVersion)) {
			current = { ...current, state: UpdateState.Ready, release: { ...release }, progress: null, error: null };
			return;
		}
		// Leftovers from an update that has already been applied (or a broken download).
		clearStaged();
	}

	restorePending();

	function parseRelease(data: GitHubRelease): UpdateRelease {
		if (!validTag(data.tag_name)) throw new Error('The release has no valid version tag.');
		const tag = data.tag_name;
		const assets = Array.isArray(data.assets) ? (data.assets as GitHubAsset[]) : [];
		const expectedName = `xenia-${tag}.tar.gz`;
		const asset = assets.find((candidate) => candidate.name === expectedName);
		if (!asset) throw new UpdateErrorMarker(UpdateError.NoAsset, `The release has no ${expectedName} asset.`);
		if (typeof asset.browser_download_url !== 'string') throw new Error('The release asset has no download address.');
		const url = new URL(asset.browser_download_url);
		if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('The release asset has an invalid address.');
		const size = typeof asset.size === 'number' && Number.isFinite(asset.size) && asset.size >= 0 ? asset.size : 0;
		const digest =
			typeof asset.digest === 'string' && /^sha256:[0-9a-f]+$/i.test(asset.digest) ? asset.digest : undefined;
		return {
			version: tag,
			notes: typeof data.body === 'string' ? data.body.slice(0, MAX_NOTES_LENGTH) : '',
			url: typeof data.html_url === 'string' ? data.html_url : '',
			assetName: expectedName,
			assetUrl: url.toString(),
			assetSize: size,
			...(digest ? { digest } : {})
		};
	}

	async function check(): Promise<UpdateStatus> {
		if (!supported) return snapshot();
		if (
			current.state === UpdateState.Ready ||
			current.state === UpdateState.Downloading ||
			current.state === UpdateState.Restarting
		) {
			return snapshot();
		}
		if (checkInFlight) return checkInFlight;

		current = { ...current, state: UpdateState.Checking, error: null };
		checkInFlight = (async () => {
			try {
				const response = await fetchImpl(releasesUrl, {
					headers: {
						accept: 'application/vnd.github+json',
						'user-agent': 'xenia-updater'
					},
					signal: AbortSignal.timeout(CHECK_TIMEOUT_MS)
				});
				if (!response.ok) throw new Error(`GitHub answered with ${response.status}.`);
				const data = (await response.json()) as GitHubRelease;
				if (!validTag(data.tag_name)) throw new Error('The release has no valid version tag.');
				if (!isNewerVersion(data.tag_name, options.currentVersion)) {
					current = { ...current, state: UpdateState.UpToDate, release: null, progress: null, error: null };
					return snapshot();
				}
				const release = parseRelease(data);
				current = { ...current, state: UpdateState.Available, release, progress: null, error: null };
			} catch (error) {
				const code = error instanceof UpdateErrorMarker ? error.code : UpdateError.CheckFailed;
				current = {
					...current,
					state: UpdateState.Error,
					release: null,
					progress: null,
					error: code
				};
				if (!(error instanceof UpdateErrorMarker)) console.warn(`Update check failed: ${errorMessage(error)}`);
			} finally {
				checkInFlight = undefined;
			}
			return snapshot();
		})();
		return checkInFlight;
	}

	function setProgress(progress: UpdateProgress): void {
		current = { ...current, progress };
	}

	async function downloadInBackground(release: UpdateRelease): Promise<void> {
		let writer: ReturnType<ReturnType<typeof Bun.file>['writer']> | undefined;
		const controller = new AbortController();
		let idleTimer: ReturnType<typeof setTimeout> | undefined;
		function resetIdleTimer(): void {
			clearTimeout(idleTimer);
			idleTimer = setTimeout(() => controller.abort(), DOWNLOAD_IDLE_TIMEOUT_MS);
		}
		try {
			mkdirSync(updateDir, { recursive: true });
			// A previous ready/staging update is replaced by this download.
			clearStaged();
			resetIdleTimer();
			const response = await fetchImpl(release.assetUrl, {
				headers: { 'user-agent': 'xenia-updater' },
				signal: controller.signal
			});
			if (!response.ok || !response.body) throw new Error(`Download answered with ${response.status}.`);

			const headerLength = Number(response.headers.get('content-length'));
			const total =
				Number.isFinite(headerLength) && headerLength > 0 ? headerLength : release.assetSize;
			let downloaded = 0;
			setProgress({ downloaded, total });

			const expectedDigest = release.digest?.toLowerCase().startsWith('sha256:')
				? release.digest.slice(7).toLowerCase()
				: null;
			const hasher = expectedDigest ? new Bun.CryptoHasher('sha256') : null;

			writer = Bun.file(archivePath).writer();
			const reader = response.body.getReader();
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				if (!value || value.byteLength === 0) continue;
				resetIdleTimer();
				await writer.write(value);
				hasher?.update(value);
				downloaded += value.byteLength;
				setProgress({ downloaded, total });
			}
			await writer.end();
			writer = undefined;

			if (hasher && expectedDigest && hasher.digest('hex') !== expectedDigest) {
				throw new Error('The update file does not match its checksum.');
			}

			extractReleaseArchive(archivePath, stagingDir);
			remove(readyDir);
			renameSync(stagingDir, readyDir);
			writePending(release);
			remove(archivePath);
			current = {
				...current,
				state: UpdateState.Ready,
				release: { ...release },
				progress: { downloaded, total },
				error: null
			};
		} catch (error) {
			if (writer) {
				try {
					await writer.end();
				} catch {
					// The partial file is removed below anyway.
				}
			}
			clearStaged();
			current = {
				...current,
				state: UpdateState.Error,
				release,
				progress: null,
				error: UpdateError.DownloadFailed
			};
			console.warn(`Update download failed: ${errorMessage(error)}`);
		} finally {
			clearTimeout(idleTimer);
			downloadInFlight = undefined;
		}
	}

	function download(): UpdateStatus {
		if (!supported) return snapshot();
		if (
			current.state === UpdateState.Downloading ||
			current.state === UpdateState.Ready ||
			current.state === UpdateState.Restarting ||
			downloadInFlight
		) {
			return snapshot();
		}
		const release = current.release;
		const canStart =
			release !== null &&
			isNewerVersion(release.version, options.currentVersion) &&
			(current.state === UpdateState.Available ||
				(current.state === UpdateState.Error && current.error === UpdateError.DownloadFailed));
		if (!canStart || !release) return snapshot();

		current = {
			...current,
			state: UpdateState.Downloading,
			progress: { downloaded: 0, total: release.assetSize },
			error: null
		};
		downloadInFlight = downloadInBackground({ ...release });
		return snapshot();
	}

	function markRestarting(): UpdateStatus | null {
		const readyOrRetry =
			current.state === UpdateState.Ready ||
			(current.state === UpdateState.Error && current.error === UpdateError.RestartFailed);
		if (!supported || !readyOrRetry || !hasReadyFiles()) return null;
		current = { ...current, state: UpdateState.Restarting, error: null };
		return snapshot();
	}

	function restartFailed(): UpdateStatus {
		if (current.state !== UpdateState.Restarting) return snapshot();
		current = { ...current, state: UpdateState.Error, error: UpdateError.RestartFailed };
		return snapshot();
	}

	return { status: snapshot, check, download, markRestarting, restartFailed };
}

/** Lets check() distinguish "no asset in the release" from a generic network/parse failure. */
class UpdateErrorMarker extends Error {
	constructor(
		readonly code: UpdateError,
		message: string
	) {
		super(message);
	}
}
