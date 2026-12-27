<script lang="ts">
	// The update dialog opened from the navbar icon: offers the download, shows its progress, then
	// offers the restart that swaps in the new build. Closing it keeps the download going; Settings
	// shows the same state and the "Restart now" button once it is ready.
	import { t } from '#lib/i18n/t.js';
	import {
		UpdateError,
		UpdateState,
		displayVersion,
		updateErrorKey,
		updatePercent
	} from '#lib/updates.js';
	import { checkForUpdates, downloadUpdate, restartApp, updateStatus } from '#lib/update-client.svelte.js';
	import ReleaseNotes from './ReleaseNotes.svelte';

	let dialog: HTMLDialogElement;
	const status = $derived(updateStatus());
	const progressPercent = $derived(updatePercent(status?.progress ?? null));
	const version = $derived(status?.release ? displayVersion(status.release.version) : '');

	// The release notes start as a collapsed preview; the toggle below expands them to the full changelog.
	let notesExpanded = $state(false);
	let notesBox = $state<HTMLDivElement>();
	let canExpand = $state(false);

	// Show the toggle only when the preview hides some notes, so a short changelog has no pointless button.
	$effect(() => {
		void status?.release?.notes;
		void notesExpanded;
		const box = notesBox;
		if (!box) return;
		canExpand = box.scrollHeight > box.clientHeight + 1;
	});

	export function open() {
		notesExpanded = false;
		if (!dialog.open) dialog.showModal();
	}
</script>

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="update-title">
	{#if status}
		<div class="modal-box">
			{#if status.state === UpdateState.Available && status.release}
				<h3 id="update-title" class="text-lg font-bold">{t('update.availableTitle')}</h3>
				<p class="mt-2">{t('update.availableBody', { version })}</p>
				{#if status.release.notes}
					<div class="mt-4 rounded-box border border-base-content/10 bg-base-300 p-3 text-base-content/80 shadow-inner">
						<p class="mb-2 text-xs font-semibold tracking-wide text-base-content/60 uppercase">
							{t('update.whatsNew')}
						</p>
						<div
							bind:this={notesBox}
							class:relative={!notesExpanded}
							class:max-h-32={!notesExpanded}
							class:overflow-hidden={!notesExpanded}
							class:max-h-56={notesExpanded}
							class:overflow-y-auto={notesExpanded}
						>
							<ReleaseNotes notes={status.release.notes} />
							{#if !notesExpanded}
								<div
									class="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-linear-to-t from-base-300 to-transparent"
									aria-hidden="true"
								></div>
							{/if}
						</div>
						{#if canExpand || notesExpanded}
							<button
								type="button"
								class="btn btn-ghost btn-xs mt-1.5"
								aria-expanded={notesExpanded}
								onclick={() => (notesExpanded = !notesExpanded)}
							>
								{notesExpanded ? t('update.showLess') : t('update.showMore')}
							</button>
						{/if}
					</div>
				{/if}
				<div class="modal-action">
					<form method="dialog"><button class="btn">{t('update.later')}</button></form>
					<button type="button" class="btn btn-primary" onclick={() => void downloadUpdate()}>
						{t('update.download')}
					</button>
				</div>
			{:else if status.state === UpdateState.Downloading}
				<h3 id="update-title" class="text-lg font-bold">{t('update.downloadingTitle')}</h3>
				<p class="mt-2">{t('update.downloadingBody', { version })}</p>
				<progress
					class="progress progress-primary mt-3 w-full"
					value={progressPercent ?? undefined}
					max="100"
					aria-label={t('update.downloadingTitle')}
				></progress>
				{#if progressPercent !== null}
					<p class="mt-1 text-right text-sm text-base-content/60">{progressPercent}%</p>
				{/if}
				<div class="modal-action">
					<form method="dialog"><button class="btn">{t('update.later')}</button></form>
				</div>
			{:else if status.state === UpdateState.Ready && status.release}
				<h3 id="update-title" class="text-lg font-bold">{t('update.readyTitle')}</h3>
				<p class="mt-2">{t('update.readyBody', { version })}</p>
				<div class="modal-action">
					<form method="dialog"><button class="btn">{t('update.later')}</button></form>
					<button type="button" class="btn btn-primary" onclick={() => void restartApp()}>
						{t('update.restart')}
					</button>
				</div>
			{:else if status.state === UpdateState.Restarting}
				<h3 id="update-title" class="text-lg font-bold">{t('update.restartingTitle')}</h3>
				<p class="mt-2">{t('update.restartingBody')}</p>
				<div class="mt-4 flex items-center gap-3 text-sm text-base-content/60">
					<span class="loading loading-spinner loading-sm" aria-hidden="true"></span>
					<span>{t('update.restartingTitle')}…</span>
				</div>
			{:else if status.state === UpdateState.Error}
				<h3 id="update-title" class="text-lg font-bold">{t('update.errorTitle')}</h3>
				<p class="mt-2 text-error" role="alert">{t(updateErrorKey(status.error))}</p>
				<div class="modal-action">
					<form method="dialog"><button class="btn">{t('update.later')}</button></form>
					{#if status.error === UpdateError.RestartFailed && status.release}
						<button type="button" class="btn btn-primary" onclick={() => void restartApp()}>
							{t('update.restart')}
						</button>
					{:else if status.release}
						<button type="button" class="btn btn-primary" onclick={() => void downloadUpdate()}>
							{t('update.download')}
						</button>
					{:else}
						<button type="button" class="btn btn-primary" onclick={() => void checkForUpdates()}>
							{t('update.check')}
						</button>
					{/if}
				</div>
			{:else}
				<h3 id="update-title" class="text-lg font-bold">{t('update.upToDate')}</h3>
				<div class="modal-action">
					<form method="dialog"><button class="btn">{t('common.close')}</button></form>
				</div>
			{/if}
		</div>
		<form method="dialog" class="modal-backdrop"><button tabindex="-1" aria-hidden="true">{t('common.close')}</button></form>
	{/if}
</dialog>
