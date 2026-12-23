<script lang="ts">
	// App settings: General (language, dark mode placeholder), Security (password, 2FA placeholder)
	// and Updates (check, download, restart).
	import type { Translatable } from '#lib/i18n/index.js';
	import { t } from '#lib/i18n/t.js';
	import { SettingsTab } from '#lib/settings.js';
	import { UpdateState, displayVersion, updateErrorKey, updatePercent } from '#lib/updates.js';
	import {
		checkForUpdates,
		downloadUpdate,
		refreshUpdates,
		restartApp,
		updateStatus
	} from '#lib/update-client.svelte.js';
	import LanguageSelect from './LanguageSelect.svelte';

	let dialog: HTMLDialogElement;
	let tab = $state<SettingsTab>(SettingsTab.General);
	const status = $derived(updateStatus());
	const progressPercent = $derived(updatePercent(status?.progress ?? null));
	const version = $derived(status?.release ? displayVersion(status.release.version) : '');

	let currentPassword = $state('');
	let newPassword = $state('');
	let confirmPassword = $state('');
	let changingPassword = $state(false);
	let passwordError = $state<Translatable | null>(null);
	let passwordChanged = $state(false);

	export function open(tabToShow: SettingsTab = SettingsTab.General) {
		tab = tabToShow;
		passwordError = null;
		passwordChanged = false;
		dialog.showModal();
		void refreshUpdates();
	}

	async function changePassword(event: SubmitEvent) {
		event.preventDefault();
		if (changingPassword) return;
		passwordError = null;
		passwordChanged = false;
		if (newPassword !== confirmPassword) {
			passwordError = { key: 'register.passwordMismatch' };
			return;
		}
		changingPassword = true;
		try {
			const response = await fetch('/account/password', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
				cache: 'no-store'
			});
			if (response.status === 401) {
				window.location.assign('/login');
				return;
			}
			const data = (await response.json().catch(() => ({}))) as { error?: Translatable };
			if (!response.ok) {
				passwordError = data.error ?? { key: 'error.generic' };
				return;
			}
			passwordChanged = true;
			currentPassword = '';
			newPassword = '';
			confirmPassword = '';
		} catch {
			passwordError = { key: 'error.generic' };
		} finally {
			changingPassword = false;
		}
	}

	function selectTab(next: SettingsTab) {
		tab = next;
		if (next === SettingsTab.Updates) void refreshUpdates();
	}

	function tabClass(active: boolean) {
		return [
			'flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-box px-2 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:px-3 sm:text-sm',
			active
				? 'bg-base-100 text-base-content shadow-sm ring-1 ring-base-content/15'
				: 'text-base-content/75 hover:bg-base-100/60 hover:text-base-content'
		];
	}
</script>

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="settings-title">
	<div class="modal-box">
		<h3 id="settings-title" class="text-lg font-bold">{t('settings.title')}</h3>

		<div role="tablist" class="mt-3 flex gap-1 rounded-box border border-base-content/10 bg-base-300/60 p-1">
			<button
				type="button"
				role="tab"
				id="settings-tab-general"
				aria-controls="settings-panel-general"
				aria-selected={tab === SettingsTab.General}
				class={tabClass(tab === SettingsTab.General)}
				onclick={() => selectTab(SettingsTab.General)}
			>
				<span class="truncate">{t('settings.general')}</span>
			</button>
			<button
				type="button"
				role="tab"
				id="settings-tab-security"
				aria-controls="settings-panel-security"
				aria-selected={tab === SettingsTab.Security}
				class={tabClass(tab === SettingsTab.Security)}
				onclick={() => selectTab(SettingsTab.Security)}
			>
				<span class="truncate">{t('settings.security')}</span>
			</button>
			<button
				type="button"
				role="tab"
				id="settings-tab-updates"
				aria-controls="settings-panel-updates"
				aria-selected={tab === SettingsTab.Updates}
				class={tabClass(tab === SettingsTab.Updates)}
				onclick={() => selectTab(SettingsTab.Updates)}
			>
				<span class="truncate">{t('settings.updates')}</span>
				{#if status?.state === UpdateState.Ready}
					<span class="inline-block h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true"></span>
				{/if}
			</button>
		</div>

		{#if tab === SettingsTab.General}
			<div id="settings-panel-general" role="tabpanel" aria-labelledby="settings-tab-general">
				<ul class="mt-4 divide-y divide-base-content/10">
					<li class="flex items-center justify-between gap-4 py-3">
						<label for="settings-language" class="font-medium">{t('settings.language')}</label>
						<LanguageSelect id="settings-language" class="w-44 shrink-0" />
					</li>
					<li class="flex items-center justify-between gap-4 py-3">
						<div>
							<p class="font-medium">{t('settings.darkMode')}</p>
							<p class="text-sm text-base-content/60">{t('settings.darkModeHint')}</p>
						</div>
						<span class="badge shrink-0 badge-ghost">{t('common.comingSoon')}</span>
					</li>
				</ul>
			</div>
		{:else if tab === SettingsTab.Security}
			<div id="settings-panel-security" role="tabpanel" aria-labelledby="settings-tab-security" class="mt-4">
				<div>
					<h4 class="font-semibold">{t('security.passwordTitle')}</h4>
					<p class="mt-1 text-sm text-base-content/60">{t('security.passwordHint')}</p>
				</div>

				{#if passwordChanged}
					<div role="status" class="alert alert-soft alert-success mt-3 text-sm">
						{t('security.passwordChanged')}
					</div>
				{/if}
				{#if passwordError}
					<div role="alert" class="alert alert-soft alert-error mt-3 text-sm">
						{t(passwordError)}
					</div>
				{/if}

				<form class="mt-3 flex flex-col gap-3" onsubmit={changePassword}>
					<div class="flex flex-col gap-1">
						<label for="settings-current-password" class="text-sm font-medium">{t('security.currentPassword')}</label>
						<input
							id="settings-current-password"
							type="password"
							class="input w-full"
							autocomplete="current-password"
							required
							bind:value={currentPassword}
						/>
					</div>
					<div class="flex flex-col gap-1">
						<label for="settings-new-password" class="text-sm font-medium">{t('security.newPassword')}</label>
						<input
							id="settings-new-password"
							type="password"
							class="input w-full"
							autocomplete="new-password"
							required
							bind:value={newPassword}
						/>
					</div>
					<div class="flex flex-col gap-1">
						<label for="settings-confirm-password" class="text-sm font-medium">{t('register.confirmPassword')}</label>
						<input
							id="settings-confirm-password"
							type="password"
							class="input w-full"
							autocomplete="new-password"
							required
							bind:value={confirmPassword}
						/>
					</div>
					<button type="submit" class="btn btn-primary self-start" disabled={changingPassword}>
						{#if changingPassword}
							<span class="loading loading-spinner loading-sm" aria-hidden="true"></span>
						{/if}
						{t('security.changePassword')}
					</button>
				</form>

				<div class="mt-6 flex items-center justify-between gap-4 border-t border-base-content/10 pt-4">
					<div>
						<h4 class="font-semibold">{t('security.twoFactorTitle')}</h4>
						<p class="mt-1 text-sm text-base-content/60">{t('security.twoFactorHint')}</p>
					</div>
					<span class="badge shrink-0 badge-ghost">{t('common.comingSoon')}</span>
				</div>
			</div>
		{:else}
			<div id="settings-panel-updates" role="tabpanel" aria-labelledby="settings-tab-updates" class="mt-4">
				{#if status}
					<p class="text-sm text-base-content/60">
						{t('update.current', { version: displayVersion(status.currentVersion) })}
					</p>

					{#if status.state === UpdateState.Unsupported}
						<p class="mt-3 text-sm">{t('update.unsupported')}</p>
					{:else if status.state === UpdateState.Checking}
						<p class="mt-3 flex items-center gap-2 text-sm">
							<span class="loading loading-spinner loading-sm" aria-hidden="true"></span>
							{t('update.checking')}
						</p>
					{:else if status.state === UpdateState.UpToDate}
						<p class="mt-3 text-sm">{t('update.upToDate')}</p>
					{:else if status.state === UpdateState.Available && status.release}
						<p class="mt-3">{t('update.availableBody', { version })}</p>
						<button type="button" class="btn mt-3 btn-primary" onclick={() => void downloadUpdate()}>
							{t('update.download')}
						</button>
					{:else if status.state === UpdateState.Downloading}
						<p class="mt-3">{t('update.downloadingBody', { version })}</p>
						<progress
							class="progress progress-primary mt-2 w-full"
							value={progressPercent ?? undefined}
							max="100"
							aria-label={t('update.downloadingTitle')}
						></progress>
						{#if progressPercent !== null}
							<p class="mt-1 text-right text-sm text-base-content/60">{progressPercent}%</p>
						{/if}
					{:else if status.state === UpdateState.Ready && status.release}
						<p class="mt-3">{t('update.readyBody', { version })}</p>
						<button type="button" class="btn mt-3 btn-primary" onclick={() => void restartApp()}>
							{t('update.restart')}
						</button>
					{:else if status.state === UpdateState.Restarting}
						<p class="mt-3 flex items-center gap-2 text-sm">
							<span class="loading loading-spinner loading-sm" aria-hidden="true"></span>
							{t('update.restartingBody')}
						</p>
					{:else if status.state === UpdateState.Error}
						<div role="alert" class="alert alert-soft alert-error mt-3 text-sm">
							{t(updateErrorKey(status.error))}
						</div>
						{#if status.release}
							<button type="button" class="btn mt-3 btn-primary" onclick={() => void downloadUpdate()}>
								{t('update.download')}
							</button>
						{/if}
					{:else}
						<p class="mt-3 text-sm">{t('update.notChecked')}</p>
					{/if}

					{#if status.state !== UpdateState.Unsupported}
						<button
							type="button"
							class="btn mt-4 w-full"
							disabled={status.state === UpdateState.Checking ||
								status.state === UpdateState.Downloading ||
								status.state === UpdateState.Ready ||
								status.state === UpdateState.Restarting}
							onclick={() => void checkForUpdates()}
						>
							{#if status.state === UpdateState.Checking}
								<span class="loading loading-spinner loading-sm" aria-hidden="true"></span>
							{/if}
							{t('update.check')}
						</button>
					{/if}
				{/if}
			</div>
		{/if}

		<div class="modal-action">
			<form method="dialog"><button class="btn">{t('common.close')}</button></form>
		</div>
	</div>
	<!-- Clicking beside the dialog closes it (mouse/touch only; keyboard users have Esc and the visible button). -->
	<form method="dialog" class="modal-backdrop"><button tabindex="-1" aria-hidden="true">{t('common.close')}</button></form>
</dialog>
