// Mock GitHub "latest release" API for the browser tests. Serves a tiny update archive (not a real
// build: the tests stop before restarting) and throttles the download so the progress bar is visible.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 4174;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const TAG = 'v9.9.9';
const ASSET_NAME = `xenia-${TAG}.tar.gz`;

const fixtureDir = mkdtempSync(join(tmpdir(), 'xenia-mock-release-'));
let archive: Uint8Array;
try {
	mkdirSync(join(fixtureDir, 'build'), { recursive: true });
	writeFileSync(join(fixtureDir, 'build', 'index.js'), '// mock update build\n');
	writeFileSync(join(fixtureDir, 'update-tools.js'), '// mock update tools\n');
	const archivePath = join(fixtureDir, 'release.tar.gz');
	const result = Bun.spawnSync(['tar', '-czf', archivePath, '-C', fixtureDir, 'build', 'update-tools.js'], {
		stdout: 'pipe',
		stderr: 'pipe'
	});
	if (result.exitCode !== 0) throw new Error(result.stderr.toString());
	archive = new Uint8Array(readFileSync(archivePath));
} finally {
	rmSync(fixtureDir, { recursive: true, force: true });
}

const digest = `sha256:${new Bun.CryptoHasher('sha256').update(archive).digest('hex')}`;
let checkRequests = 0;

Bun.serve({
	port: PORT,
	hostname: '127.0.0.1',
	fetch(request) {
		const url = new URL(request.url);
		if (url.pathname === '/health') return new Response('OK');
		if (url.pathname === '/requests') return Response.json({ checks: checkRequests });
		if (url.pathname === '/releases/latest') {
			checkRequests++;
			return Response.json({
				tag_name: TAG,
				name: `Xenia ${TAG}`,
				body: "## What's Changed\n* **Test** release notes.",
				html_url: `https://example.test/releases/${TAG}`,
				draft: false,
				prerelease: false,
				assets: [
					{
						name: ASSET_NAME,
						browser_download_url: `${ORIGIN}/assets/${ASSET_NAME}`,
						size: archive.byteLength,
						digest
					}
				]
			});
		}
		if (url.pathname === `/assets/${ASSET_NAME}`) {
			const chunkSize = Math.max(1, Math.ceil(archive.byteLength / 10));
			const stream = new ReadableStream<Uint8Array>({
				async start(controller) {
					for (let offset = 0; offset < archive.byteLength; offset += chunkSize) {
						controller.enqueue(archive.subarray(offset, offset + chunkSize));
						await Bun.sleep(200);
					}
					controller.close();
				}
			});
			return new Response(stream, {
				headers: { 'content-type': 'application/gzip', 'content-length': String(archive.byteLength) }
			});
		}
		return new Response('not found', { status: 404 });
	}
});
console.log(`Mock release server listening on ${ORIGIN}`);
