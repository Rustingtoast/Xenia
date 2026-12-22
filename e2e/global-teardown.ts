// Remove whatever the update tests downloaded so the workspace is left clean.
import { rmSync } from 'node:fs';

export default function globalTeardown() {
	rmSync('storage/update', { recursive: true, force: true });
}
