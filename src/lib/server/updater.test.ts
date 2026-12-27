import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UpdateError, UpdateState, type UpdateStatus } from '../updates.js';
import { createUpdater, type Updater } from './updater.js';

const cleanups: (() => void)[] = [];

afterEach(() => {
	while (cleanups.length > 0) cleanups.pop()!();
});

function tempAppDir(): string {
	const dir = mkdtempSync(join(tmpdir(), 'xenia-updater-test-'));
	cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

/** A minimal release archive with the files the updater expects. */
function releaseArchive(extraEntries?: (root: string) => void): Uint8Array {
	const root = mkdtempSync(join(tmpdir(), 'xenia-release-fixture-'));
	const archive = join(root, 'release.tar.gz');
	try {
		mkdirSync(join(root, 'build'), { recursive: true });
		writeFileSync(join(root, 'build', 'index.js'), "console.log('new version');\n");
		writeFileSync(join(root, 'update-tools.js'), "console.log('tools');\n");
		extraEntries?.(root);
		const result = Bun.spawnSync(['tar', '-czf', archive, '-C', root, 'build', 'update-tools.js'], {
			stdout: 'pipe',
			stderr: 'pipe'
		});
		if (result.exitCode !== 0) throw new Error(result.stderr.toString());
		return new Uint8Array(readFileSync(archive));
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

function sha256(bytes: Uint8Array): string {
	return new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
}

type ReleaseServer = {
	url: string;
	assetRequests: () => number;
	stop: () => void;
};

function releaseServer(options: {
	archive?: Uint8Array;
	tag?: string;
	assets?: unknown[];
	digest?: string | null;
	/** A digest value sent as-is (e.g. not in "sha256:" form), to test validation. */
	rawDigest?: string;
	onAsset?: () => Response;
}): ReleaseServer {
	const archive = options.archive ?? releaseArchive();
	const tag = options.tag ?? 'v1.0.0';
	let base = '';
	let assetRequests = 0;
	const server = Bun.serve({
		port: 0,
		hostname: '127.0.0.1',
		fetch(request) {
			const url = new URL(request.url);
			if (url.pathname === '/releases/latest') {
				const assets =
					options.assets ??
					[
						{
							name: `xenia-${tag}.tar.gz`,
							browser_download_url: `${base}/assets/xenia-${tag}.tar.gz`,
							size: archive.byteLength,
							digest:
								options.rawDigest ??
								(options.digest === null ? undefined : `sha256:${options.digest ?? sha256(archive)}`)
						}
					];
				return Response.json({
					tag_name: tag,
					body: 'Release notes',
					html_url: `https://example.test/${tag}`,
					assets
				});
			}
			if (url.pathname.startsWith('/assets/')) {
				assetRequests++;
				if (options.onAsset) return options.onAsset();
				return new Response(archive as unknown as BodyInit, {
					headers: { 'content-length': String(archive.byteLength) }
				});
			}
			return new Response('not found', { status: 404 });
		}
	});
	base = `http://127.0.0.1:${server.port}`;
	const stop = () => server.stop(true);
	cleanups.push(stop);
	return { url: `${base}/releases/latest`, assetRequests: () => assetRequests, stop };
}

async function waitForState(updater: Updater, expected: UpdateState, timeoutMs = 5000): Promise<UpdateStatus> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const status = updater.status();
		if (status.state === expected) return status;
		if (Date.now() > deadline) {
			throw new Error(`Timed out waiting for ${expected}; still ${status.state} (${status.error ?? 'no error'})`);
		}
		await Bun.sleep(10);
	}
}

describe('check', () => {
	test('offers a newer release with its asset and notes', async () => {
		const server = releaseServer({});
		const updater = createUpdater({
			appDir: tempAppDir(),
			currentVersion: '0.9.0',
			releasesUrl: server.url
		});
		expect(updater.status().state).toBe(UpdateState.Idle);

		const status = await updater.check();
		expect(status.state).toBe(UpdateState.Available);
		expect(status.release).toMatchObject({
			version: 'v1.0.0',
			notes: 'Release notes',
			assetName: 'xenia-v1.0.0.tar.gz'
		});
		expect(status.release!.assetSize).toBeGreaterThan(0);
		expect(status.release!.assetUrl).toEndWith('/assets/xenia-v1.0.0.tar.gz');
		expect(status.release!.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
	});

	test('reports up to date when the release is not newer', async () => {
		const server = releaseServer({ tag: 'v1.0.0' });
		const updater = createUpdater({ appDir: tempAppDir(), currentVersion: '1.0.0', releasesUrl: server.url });
		const status = await updater.check();
		expect(status.state).toBe(UpdateState.UpToDate);
		expect(status.release).toBeNull();
	});

	test('reports a release without the update asset', async () => {
		const server = releaseServer({ assets: [{ name: 'source.zip', browser_download_url: 'https://example.test/x' }] });
		const updater = createUpdater({ appDir: tempAppDir(), currentVersion: '0.1.0', releasesUrl: server.url });
		const status = await updater.check();
		expect(status.state).toBe(UpdateState.Error);
		expect(status.error).toBe(UpdateError.NoAsset);
	});

	test('maps network failures to a check error', async () => {
		const updater = createUpdater({
			appDir: tempAppDir(),
			currentVersion: '0.1.0',
			releasesUrl: 'http://127.0.0.1:1/releases/latest',
			fetch: (async () => {
				throw new Error('offline');
			}) as unknown as typeof fetch
		});
		const status = await updater.check();
		expect(status.state).toBe(UpdateState.Error);
		expect(status.error).toBe(UpdateError.CheckFailed);
	});

	test('does nothing in unsupported mode', async () => {
		const updater = createUpdater({
			appDir: tempAppDir(),
			currentVersion: '0.1.0',
			supported: false,
			fetch: (async () => {
				throw new Error('should not be called');
			}) as unknown as typeof fetch
		});
		expect(updater.status().state).toBe(UpdateState.Unsupported);
		expect((await updater.check()).state).toBe(UpdateState.Unsupported);
		expect(updater.download().state).toBe(UpdateState.Unsupported);
		expect(updater.markRestarting()).toBeNull();
	});
});

describe('download and pending state', () => {
	test('downloads, verifies the checksum, extracts and remembers the pending update', async () => {
		const archive = releaseArchive();
		const server = releaseServer({ archive });
		const appDir = tempAppDir();
		const updater = createUpdater({ appDir, currentVersion: '0.9.0', releasesUrl: server.url });

		await updater.check();
		const started = updater.download();
		expect(started.state).toBe(UpdateState.Downloading);
		expect(started.progress).toEqual({ downloaded: 0, total: archive.byteLength });

		const ready = await waitForState(updater, UpdateState.Ready);
		expect(ready.release?.version).toBe('v1.0.0');
		expect(existsSync(join(appDir, 'storage', 'update', 'ready', 'build', 'index.js'))).toBe(true);
		expect(existsSync(join(appDir, 'storage', 'update', 'ready', 'update-tools.js'))).toBe(true);
		expect(existsSync(join(appDir, 'storage', 'update', 'pending.json'))).toBe(true);
		expect(existsSync(join(appDir, 'storage', 'update', 'staging'))).toBe(false);
		expect(existsSync(join(appDir, 'storage', 'update', 'download.tar.gz'))).toBe(false);

		// The current (old) version keeps seeing the ready update across its own status polling/reloads.
		const restartedOld = createUpdater({ appDir, currentVersion: '0.9.0', releasesUrl: server.url });
		expect(restartedOld.status().state).toBe(UpdateState.Ready);
		expect(restartedOld.status().release?.version).toBe('v1.0.0');

		// Once the new version is the running one, the leftover pending folder is cleaned up.
		const updated = createUpdater({ appDir, currentVersion: '1.0.0', releasesUrl: server.url });
		expect(updated.status().state).toBe(UpdateState.Idle);
		expect(existsSync(join(appDir, 'storage', 'update', 'ready'))).toBe(false);
		expect(existsSync(join(appDir, 'storage', 'update', 'pending.json'))).toBe(false);
	});

	test('rejects a file that does not match the release checksum', async () => {
		const archive = releaseArchive();
		const server = releaseServer({ archive, digest: '0'.repeat(64) });
		const appDir = tempAppDir();
		const updater = createUpdater({ appDir, currentVersion: '0.9.0', releasesUrl: server.url });
		await updater.check();
		updater.download();

		const failed = await waitForState(updater, UpdateState.Error);
		expect(failed.error).toBe(UpdateError.DownloadFailed);
		expect(failed.release?.version).toBe('v1.0.0'); // can be retried
		expect(existsSync(join(appDir, 'storage', 'update', 'ready'))).toBe(false);
		expect(existsSync(join(appDir, 'storage', 'update', 'pending.json'))).toBe(false);
	});

	test('refuses archives with unexpected files', async () => {
		// tar of a directory with an entry outside build/ and update-tools.js.
		const root = mkdtempSync(join(tmpdir(), 'xenia-bad-release-'));
		const archivePath = join(root, 'release.tar.gz');
		mkdirSync(join(root, 'build'), { recursive: true });
		writeFileSync(join(root, 'build', 'index.js'), 'x');
		writeFileSync(join(root, 'update-tools.js'), 'x');
		writeFileSync(join(root, 'evil.sh'), 'x');
		Bun.spawnSync(['tar', '-czf', archivePath, '-C', root, 'build', 'update-tools.js', 'evil.sh']);
		const archive = new Uint8Array(readFileSync(archivePath));
		rmSync(root, { recursive: true, force: true });
		const server = releaseServer({ archive });
		const updater = createUpdater({ appDir: tempAppDir(), currentVersion: '0.9.0', releasesUrl: server.url });
		await updater.check();
		updater.download();
		const failed = await waitForState(updater, UpdateState.Error);
		expect(failed.error).toBe(UpdateError.DownloadFailed);
	});

	test('refuses archives with symlinks even when their names look allowed', async () => {
		const root = mkdtempSync(join(tmpdir(), 'xenia-symlink-release-'));
		const archivePath = join(root, 'release.tar.gz');
		mkdirSync(join(root, 'build'), { recursive: true });
		writeFileSync(join(root, 'build', 'index.js'), 'x');
		writeFileSync(join(root, 'update-tools.js'), 'x');
		symlinkSync('/etc/passwd', join(root, 'build', 'leak'));
		Bun.spawnSync(['tar', '-czf', archivePath, '-C', root, 'build', 'update-tools.js']);
		const archive = new Uint8Array(readFileSync(archivePath));
		rmSync(root, { recursive: true, force: true });

		const server = releaseServer({ archive });
		const appDir = tempAppDir();
		const updater = createUpdater({ appDir, currentVersion: '0.9.0', releasesUrl: server.url });
		await updater.check();
		updater.download();
		const failed = await waitForState(updater, UpdateState.Error);
		expect(failed.error).toBe(UpdateError.DownloadFailed);
		expect(existsSync(join(appDir, 'storage', 'update', 'ready'))).toBe(false);
	});

	test('markRestarting only works when a ready build exists, and a failed restart can be retried', async () => {
		const archive = releaseArchive();
		const server = releaseServer({ archive });
		const appDir = tempAppDir();
		const updater = createUpdater({ appDir, currentVersion: '0.9.0', releasesUrl: server.url });
		expect(updater.markRestarting()).toBeNull();
		await updater.check();
		expect(updater.markRestarting()).toBeNull(); // available, not downloaded yet
		updater.download();
		await waitForState(updater, UpdateState.Ready);
		expect(updater.markRestarting()?.state).toBe(UpdateState.Restarting);
		expect(updater.status().state).toBe(UpdateState.Restarting);

		// A failed restart (e.g. the service manager couldn't be called) can be tried again.
		const failed = updater.restartFailed();
		expect(failed.state).toBe(UpdateState.Error);
		expect(failed.error).toBe(UpdateError.RestartFailed);
		expect(updater.markRestarting()?.state).toBe(UpdateState.Restarting);

		// The retry is not allowed once the ready files are gone.
		rmSync(join(appDir, 'storage', 'update', 'ready'), { recursive: true, force: true });
		updater.restartFailed();
		expect(updater.markRestarting()).toBeNull();
	});

	test('shows progress while the asset streams in', async () => {
		const archive = releaseArchive();
		const server = releaseServer({
			archive,
			onAsset: () => {
				const stream = new ReadableStream<Uint8Array>({
					async start(controller) {
						const middle = Math.floor(archive.byteLength / 2);
						controller.enqueue(archive.subarray(0, middle));
						await Bun.sleep(40);
						controller.enqueue(archive.subarray(middle));
						controller.close();
					}
				});
				return new Response(stream, { headers: { 'content-length': String(archive.byteLength) } });
			}
		});
		const updater = createUpdater({ appDir: tempAppDir(), currentVersion: '0.9.0', releasesUrl: server.url });
		await updater.check();
		updater.download();

		let sawPartial = false;
		const deadline = Date.now() + 5000;
		while (Date.now() < deadline) {
			const status = updater.status();
			if (status.state === UpdateState.Downloading && status.progress) {
				if (status.progress.downloaded > 0 && status.progress.downloaded < status.progress.total) sawPartial = true;
			}
			if (status.state === UpdateState.Ready) break;
			await Bun.sleep(5);
		}
		expect(updater.status().state).toBe(UpdateState.Ready);
		expect(sawPartial).toBe(true);
	});
});

describe('release and pending edge cases', () => {
	test('downloads a release without a checksum when GitHub omits the digest', async () => {
		const server = releaseServer({ digest: null });
		const updater = createUpdater({ appDir: tempAppDir(), currentVersion: '0.9.0', releasesUrl: server.url });
		const checked = await updater.check();
		expect(checked.state).toBe(UpdateState.Available);
		expect(checked.release?.digest).toBeUndefined();

		updater.download();
		expect((await waitForState(updater, UpdateState.Ready)).release?.version).toBe('v1.0.0');
	});

	test('ignores a digest that is not a sha256 checksum', async () => {
		const server = releaseServer({ rawDigest: 'not-a-checksum' });
		const updater = createUpdater({ appDir: tempAppDir(), currentVersion: '0.9.0', releasesUrl: server.url });
		const checked = await updater.check();
		expect(checked.state).toBe(UpdateState.Available);
		expect(checked.release?.digest).toBeUndefined();

		updater.download();
		expect((await waitForState(updater, UpdateState.Ready)).state).toBe(UpdateState.Ready);
	});

	test('starts idle and clears a corrupt pending update', () => {
		const appDir = tempAppDir();
		const updateDir = join(appDir, 'storage', 'update');
		mkdirSync(join(updateDir, 'ready', 'build'), { recursive: true });
		writeFileSync(join(updateDir, 'ready', 'build', 'index.js'), 'x');
		writeFileSync(join(updateDir, 'ready', 'update-tools.js'), 'x');
		writeFileSync(join(updateDir, 'pending.json'), 'not json');

		const updater = createUpdater({ appDir, currentVersion: '0.9.0', releasesUrl: 'http://unused' });
		expect(updater.status().state).toBe(UpdateState.Idle);
		expect(existsSync(join(updateDir, 'ready'))).toBe(false);
		expect(existsSync(join(updateDir, 'pending.json'))).toBe(false);
	});

	test('check is a no-op once a release is ready', async () => {
		const server = releaseServer({});
		const updater = createUpdater({ appDir: tempAppDir(), currentVersion: '0.9.0', releasesUrl: server.url });
		await updater.check();
		updater.download();
		await waitForState(updater, UpdateState.Ready);

		server.stop(); // if check() tried to fetch, it would now fail
		const status = await updater.check();
		expect(status.state).toBe(UpdateState.Ready);
		expect(status.release?.version).toBe('v1.0.0');
	});

	test('download can be retried after a failed download', async () => {
		const server = releaseServer({ digest: '0'.repeat(64) });
		const updater = createUpdater({ appDir: tempAppDir(), currentVersion: '0.9.0', releasesUrl: server.url });
		await updater.check();
		updater.download();
		await waitForState(updater, UpdateState.Error);

		const retry = updater.download();
		expect(retry.state).toBe(UpdateState.Downloading);
		await waitForState(updater, UpdateState.Error); // same wrong checksum, but it tried again
	});

	test('refuses an archive missing the files the updater needs', async () => {
		const root = mkdtempSync(join(tmpdir(), 'xenia-missing-files-'));
		const archivePath = join(root, 'release.tar.gz');
		writeFileSync(join(root, 'update-tools.js'), 'x'); // no build/index.js
		Bun.spawnSync(['tar', '-czf', archivePath, '-C', root, 'update-tools.js']);
		const archive = new Uint8Array(readFileSync(archivePath));
		rmSync(root, { recursive: true, force: true });

		const server = releaseServer({ archive });
		const appDir = tempAppDir();
		const updater = createUpdater({ appDir, currentVersion: '0.9.0', releasesUrl: server.url });
		await updater.check();
		updater.download();
		const failed = await waitForState(updater, UpdateState.Error);
		expect(failed.error).toBe(UpdateError.DownloadFailed);
		expect(existsSync(join(appDir, 'storage', 'update', 'ready'))).toBe(false);
	});
});
