import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import adapter from '@sveltejs/adapter-bun';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

// The displayed app version: the release tag (XENIA_VERSION, set by the release workflow) or package.json.
// It is also SvelteKit's asset version, so a newly restarted build replaces stale pages cleanly.
const packageVersion = (
	JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }
).version;
const appVersion = process.env.XENIA_VERSION || packageVersion;

// Release archives are built once and installed on servers with different addresses (http://lan-name:3000,
// https://behind-proxy, ...). adapter-bun bakes paths.origin into its request-origin constant at build time;
// rewrite that constant so the installed server's XENIA_ORIGIN (storage/server.env) is used at runtime.
// Without it, a build made without XENIA_ORIGIN assumes https and rejects plain-http form posts (CSRF).
function runtimeOrigin(): Plugin {
	return {
		name: 'xenia-runtime-origin',
		apply: 'build',
		enforce: 'post',
		buildApp: {
			// Runs after SvelteKit's adapter has written build/adapter-bun.js.
			order: 'post',
			async handler() {
				const file = join(resolve(process.env.XENIA_BUILD_DIR || 'build'), 'adapter-bun.js');
				if (!existsSync(file)) return;
				const content = readFileSync(file, 'utf8');
				if (content.includes('process.env.XENIA_ORIGIN')) return;
				// Keep a build-time origin (manual builds) as the fallback; server.env's XENIA_ORIGIN wins.
				const patched = content.replace(
					/^export const origin = (.*);$/m,
					'export const origin = process.env.XENIA_ORIGIN || $1;'
				);
				if (patched !== content) writeFileSync(file, patched);
			}
		}
	};
}

export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			version: { name: appVersion },
			// Builds a standalone Bun server into build/ (run with `bun ./build`). The server installer builds
			// updates next to it (XENIA_BUILD_DIR=build.new) while the old version keeps running.
			adapter: adapter({ out: process.env.XENIA_BUILD_DIR || 'build' }),
			paths: {
				// The public URL the app is reached at, e.g. http://192.168.1.20:3000. Needed for plain-HTTP
				// deployments: without it SvelteKit assumes https and rejects form posts as cross-site (CSRF).
				// Set at build time: XENIA_ORIGIN=http://… bun run build
				origin: process.env.XENIA_ORIGIN
			}
		}),
		runtimeOrigin()
	],
	build: {
		rollupOptions: {
			// Bun's built-in modules (bun:sqlite) are provided by the runtime, never bundled.
			external: [/^bun:/]
		}
	}
});
