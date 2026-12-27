<script lang="ts">
	// Light/dark toggle that works with every colour scheme and follows the system theme until picked.
	// - No saved choice: the default scheme leaves data-theme unset, so daisyUI follows the OS (live).
	// - Toggling saves "light" or "dark" and applies that variant of the selected colour scheme.
	// - Toggling back to whatever the OS uses clears the saved choice: the mode follows the OS again.
	// The saved choices are applied before first paint by the inline script in src/app.html.
	import { onMount } from 'svelte';
	import { t } from '#lib/i18n/t.js';
	import { Theme } from '#lib/theme.js';
	import { initializeTheme, resolvedTheme, toggleTheme } from '#lib/theme-store.svelte.js';

	let current = $derived(resolvedTheme());
	let mounted = $state(false);
	const label = $derived(
		!mounted ? t('theme.toggle') : current === Theme.Dark ? t('theme.switchToLight') : t('theme.switchToDark')
	);

	onMount(() => {
		initializeTheme();
		mounted = true;
	});
</script>

<button type="button" class="btn btn-ghost btn-circle" aria-label={label} title={label} onclick={toggleTheme}>
	{#if mounted && current === Theme.Dark}
		<!-- Sun: shown in dark mode (the theme you'd switch to) -->
		<svg class="h-6 w-6" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"
			stroke-width="2" stroke-linecap="round" aria-hidden="true">
			<circle cx="12" cy="12" r="4"></circle>
			<path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"></path>
		</svg>
	{:else if mounted}
		<!-- Moon: shown in light mode -->
		<svg class="h-6 w-6" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"
			stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
		</svg>
	{/if}
</button>
