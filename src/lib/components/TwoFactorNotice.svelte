<script lang="ts">
	// One-time banner recommending two-factor authentication to signed-in users who have not enabled it.
	// "Go to settings" opens Settings on the Security tab (see routes/+layout.svelte); "Dismiss" hides it
	// for a year. The server decides whether to render it (routes/+layout.server.ts), so a dismissed
	// notice never flashes on page load.
	import { t } from '#lib/i18n/t.js';
	import { TWO_FACTOR_NOTICE_COOKIE, TWO_FACTOR_NOTICE_MAX_AGE } from '#lib/two-factor-notice.js';

	let { show, onopen }: { show: boolean; onopen: () => void } = $props();

	let dismissed = $state(false);

	function dismiss() {
		document.cookie = `${TWO_FACTOR_NOTICE_COOKIE}=dismissed; path=/; max-age=${TWO_FACTOR_NOTICE_MAX_AGE}; samesite=lax`;
		dismissed = true;
	}
</script>

{#if show && !dismissed}
	<section
		aria-labelledby="two-factor-notice-title"
		class="mb-4 flex flex-col gap-3 rounded-box bg-base-100 p-4 shadow-sm ring-1 ring-base-content/10 sm:flex-row sm:items-center sm:gap-4"
	>
		<div class="flex-1">
			<h2 id="two-factor-notice-title" class="font-semibold">{t('twoFactorNotice.title')}</h2>
			<p class="mt-1 text-sm text-base-content/70">{t('twoFactorNotice.text')}</p>
		</div>
		<div class="flex shrink-0 flex-wrap gap-2">
			<button type="button" class="btn btn-primary sm:btn-sm" onclick={onopen}>
				{t('twoFactorNotice.openSettings')}
			</button>
			<button type="button" class="btn btn-ghost sm:btn-sm" onclick={dismiss}>
				{t('twoFactorNotice.dismiss')}
			</button>
		</div>
	</section>
{/if}
