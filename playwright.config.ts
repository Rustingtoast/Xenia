import { defineConfig, devices } from '@playwright/test';

// Browser tests run against the production build (the same Bun server that gets deployed),
// in headless Firefox, with their own database file.
const PORT = 4173;
const ORIGIN = `http://127.0.0.1:${PORT}`;
export const E2E_DATABASE_PATH = 'storage/xenia-e2e.sqlite3';

// A local fake GitHub releases API (e2e/mock-releases.ts), so update tests never touch the network.
const MOCK_PORT = 4174;
const MOCK_ORIGIN = `http://127.0.0.1:${MOCK_PORT}`;
export const E2E_RELEASES_URL = `${MOCK_ORIGIN}/releases/latest`;

export default defineConfig({
	testDir: 'e2e',
	// All tests share one server and database, so run them one after another.
	workers: 1,
	fullyParallel: false,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	reporter: process.env.CI ? 'github' : 'list',
	// Creates the test account + session before the tests run (see e2e/global-setup.ts).
	globalSetup: './e2e/global-setup.ts',
	// Cleans up downloaded update files (see e2e/global-teardown.ts).
	globalTeardown: './e2e/global-teardown.ts',
	use: {
		baseURL: ORIGIN,
		// Report a light system theme on every machine (a Mac in dark mode would otherwise leak into tests).
		colorScheme: 'light',
		// Every test starts signed in as the shared test user.
		storageState: 'test-results/storage-state.json',
		screenshot: 'only-on-failure',
		trace: 'retain-on-failure'
	},
	projects: [{ name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1400, height: 1400 } } }],
	webServer: [
		{
			command: 'bun e2e/mock-releases.ts',
			url: `${MOCK_ORIGIN}/health`,
			reuseExistingServer: false,
			timeout: 30_000
		},
		{
			command: 'bun run build && bun ./build',
			url: `${ORIGIN}/up`,
			reuseExistingServer: false,
			timeout: 180_000,
			env: {
				XENIA_ORIGIN: ORIGIN, // build time: plain-http origin, so form posts pass the CSRF check
				HOST: '127.0.0.1',
				PORT: String(PORT),
				DATABASE_PATH: E2E_DATABASE_PATH,
				XENIA_SECRET: 'e2e-secret-not-for-production',
				XENIA_RELEASES_URL: E2E_RELEASES_URL
			}
		}
	]
});
