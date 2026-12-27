<script lang="ts">
	// App settings: General (language, appearance, colour scheme), Security (password, two-factor
	// authentication) and Updates (check, download, restart).
	import { invalidate } from '$app/navigation';
	import { tick } from 'svelte';
	import type { MessageKey, Translatable } from '#lib/i18n/index.js';
	import { t } from '#lib/i18n/t.js';
	import { SettingsTab } from '#lib/settings.js';
	import { Appearance, COLOR_SCHEMES, ColorScheme, isColorScheme } from '#lib/theme.js';
	import {
		colorScheme,
		setColorScheme,
		setThemePreference,
		themePreference
	} from '#lib/theme-store.svelte.js';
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
	const appearance = $derived(themePreference());
	const scheme = $derived(colorScheme());
	const APPEARANCES = [Appearance.System, Appearance.Light, Appearance.Dark] as const;
	const APPEARANCE_KEYS: Record<Appearance, MessageKey> = {
		[Appearance.System]: 'settings.system',
		[Appearance.Light]: 'settings.light',
		[Appearance.Dark]: 'settings.dark'
	};
	const THEME_KEYS: Record<ColorScheme, MessageKey> = {
		[ColorScheme.Default]: 'theme.default',
		[ColorScheme.Nord]: 'theme.nord',
		[ColorScheme.Dracula]: 'theme.dracula',
		[ColorScheme.Cupcake]: 'theme.cupcake',
		[ColorScheme.Sunset]: 'theme.sunset'
	};

	let currentPassword = $state('');
	let newPassword = $state('');
	let confirmPassword = $state('');
	let changingPassword = $state(false);
	let passwordError = $state<Translatable | null>(null);
	let passwordChanged = $state(false);

	// Two-factor authentication: null while loading, then on/off. The enrollment flow walks through
	// `enroll` (show secret + URI, enter a code) to `recovery` (show codes once), via /account/two-factor.
	let twoFactorEnabled = $state<boolean | null>(null);
	let twoFactorStep = $state<'idle' | 'enroll' | 'recovery' | 'disabling'>('idle');
	let totpSecret = $state('');
	let totpUri = $state('');
	let totpQrCode = $state('');
	let totpCode = $state('');
	let recoveryCodes = $state<string[]>([]);
	let disablePassword = $state('');
	let twoFactorBusy = $state(false);
	let twoFactorError = $state<Translatable | null>(null);
	let twoFactorStatus = $state<Translatable | null>(null);

	function resetTwoFactor() {
		twoFactorStep = 'idle';
		totpSecret = '';
		totpUri = '';
		totpQrCode = '';
		totpCode = '';
		recoveryCodes = [];
		disablePassword = '';
		twoFactorError = null;
		twoFactorStatus = null;
	}

	export async function open(tabToShow: SettingsTab = SettingsTab.General, revealTwoFactor = false) {
		tab = tabToShow;
		passwordError = null;
		passwordChanged = false;
		resetTwoFactor();
		dialog.showModal();
		void refreshUpdates();
		void loadTwoFactorStatus();
		if (revealTwoFactor) {
			await tick();
			dialog.querySelector('#settings-two-factor')?.scrollIntoView({ block: 'start' });
		}
	}

	/** Reads the current 2FA state (and redirects to the login page if the session expired). */
	async function loadTwoFactorStatus() {
		try {
			const response = await fetch('/account/two-factor', { cache: 'no-store' });
			if (response.status === 401) {
				window.location.assign('/login');
				return;
			}
			const data = (await response.json().catch(() => ({}))) as { enabled?: boolean };
			twoFactorEnabled = Boolean(data.enabled);
		} catch {
			twoFactorEnabled = false;
		}
	}

	async function beginTwoFactor() {
		if (twoFactorBusy) return;
		twoFactorError = null;
		twoFactorBusy = true;
		try {
			const response = await fetch('/account/two-factor', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ action: 'begin' }),
				cache: 'no-store'
			});
			if (response.status === 401) {
				window.location.assign('/login');
				return;
			}
			const data = (await response.json().catch(() => ({}))) as {
				secret?: string;
				otpauthUri?: string;
				qrCodeDataUrl?: string;
				error?: Translatable;
			};
			if (!response.ok || !data.secret) {
				twoFactorError = data.error ?? { key: 'error.generic' };
				return;
			}
			totpSecret = data.secret;
			totpUri = data.otpauthUri ?? '';
			totpQrCode = data.qrCodeDataUrl ?? '';
			twoFactorStep = 'enroll';
		} catch {
			twoFactorError = { key: 'error.generic' };
		} finally {
			twoFactorBusy = false;
		}
	}

	async function enableTwoFactor() {
		if (twoFactorBusy) return;
		twoFactorError = null;
		twoFactorBusy = true;
		try {
			const response = await fetch('/account/two-factor', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ action: 'enable', secret: totpSecret, code: totpCode }),
				cache: 'no-store'
			});
			if (response.status === 401) {
				window.location.assign('/login');
				return;
			}
			const data = (await response.json().catch(() => ({}))) as {
				recoveryCodes?: string[];
				error?: Translatable;
			};
			if (!response.ok || !Array.isArray(data.recoveryCodes)) {
				twoFactorError = data.error ?? { key: 'error.generic' };
				return;
			}
			recoveryCodes = data.recoveryCodes;
			twoFactorStep = 'recovery';
		} catch {
			twoFactorError = { key: 'error.generic' };
		} finally {
			twoFactorBusy = false;
		}
	}

	function finishTwoFactor() {
		twoFactorEnabled = true;
		resetTwoFactor();
		void invalidate('app:two-factor'); // re-run the layout load so the 2FA notice disappears
	}

	async function confirmDisableTwoFactor() {
		if (twoFactorBusy) return;
		twoFactorError = null;
		twoFactorBusy = true;
		try {
			const response = await fetch('/account/two-factor', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ action: 'disable', password: disablePassword }),
				cache: 'no-store'
			});
			if (response.status === 401) {
				window.location.assign('/login');
				return;
			}
			const data = (await response.json().catch(() => ({}))) as { error?: Translatable };
			if (!response.ok) {
				twoFactorError = data.error ?? { key: 'error.generic' };
				return;
			}
			twoFactorEnabled = false;
			twoFactorStep = 'idle';
			disablePassword = '';
			twoFactorStatus = { key: 'security.twoFactorDisabled' };
			void invalidate('app:two-factor'); // re-run the layout load so twoFactorEnabled stays in sync
		} catch {
			twoFactorError = { key: 'error.generic' };
		} finally {
			twoFactorBusy = false;
		}
	}

	function cancelTwoFactor() {
		resetTwoFactor();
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
		if (next === SettingsTab.Security) void loadTwoFactorStatus();
	}

	function tabClass(active: boolean) {
		return [
			'flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-box px-2 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:px-3 sm:text-sm',
			active
				? 'bg-base-100 text-base-content shadow-sm ring-1 ring-base-content/15'
				: 'text-base-content/75 hover:bg-base-100/60 hover:text-base-content'
		];
	}

	function appearanceClass(active: boolean) {
		return [
			'flex-1 rounded-box px-2 py-1.5 text-center text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:flex-none sm:px-3 sm:text-sm',
			active
				? 'bg-base-100 text-base-content shadow-sm ring-1 ring-base-content/15'
				: 'text-base-content/75 hover:bg-base-100/60 hover:text-base-content'
		];
	}

	// Arrow keys move through the appearance choices, like a native radio group.
	function handleAppearanceKey(event: KeyboardEvent, index: number) {
		const count = APPEARANCES.length;
		let next: number | null = null;
		if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + count) % count;
		else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % count;
		if (next === null) return;
		event.preventDefault();
		setThemePreference(APPEARANCES[next]);
	}

	function changeColorScheme(event: Event & { currentTarget: HTMLSelectElement }) {
		if (isColorScheme(event.currentTarget.value)) setColorScheme(event.currentTarget.value);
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
					<li class="py-3">
						<div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
							<div class="min-w-0">
								<p id="settings-appearance-label" class="font-medium">{t('settings.appearance')}</p>
								<p class="text-sm text-base-content/60">{t('settings.appearanceHint')}</p>
							</div>
							<div
								role="radiogroup"
								aria-labelledby="settings-appearance-label"
								class="flex w-full shrink-0 gap-1 rounded-box border border-base-content/10 bg-base-300/60 p-1 sm:w-auto"
							>
								{#each APPEARANCES as option, index (option)}
									<button
										type="button"
										role="radio"
										aria-checked={appearance === option}
										tabindex={appearance === option ? 0 : -1}
										class={appearanceClass(appearance === option)}
										onclick={() => setThemePreference(option)}
										onkeydown={(event) => handleAppearanceKey(event, index)}
									>
										{t(APPEARANCE_KEYS[option])}
									</button>
								{/each}
							</div>
						</div>
					</li>
					<li class="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
						<div class="min-w-0">
							<label for="settings-theme" class="font-medium">{t('settings.theme')}</label>
							<p class="text-sm text-base-content/60">{t('settings.themeHint')}</p>
						</div>
						<select
							id="settings-theme"
							class="select w-full shrink-0 sm:w-44"
							value={scheme}
							onchange={changeColorScheme}
						>
							{#each COLOR_SCHEMES as option (option)}
								<option value={option}>{t(THEME_KEYS[option])}</option>
							{/each}
						</select>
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

				<div id="settings-two-factor" class="mt-6 border-t border-base-content/10 pt-4">
					<div>
						<h4 class="font-semibold">{t('security.twoFactorTitle')}</h4>
						<p class="mt-1 text-sm text-base-content/60">{t('security.twoFactorHint')}</p>
						{#if twoFactorEnabled}
							<span class="badge badge-soft badge-success mt-2">{t('security.twoFactorEnabled')}</span>
						{/if}
					</div>

					{#if twoFactorStep === 'enroll'}
						<p class="mt-3 text-sm">{t('security.twoFactorEnrollHint')}</p>
						<div class="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start">
							{#if totpQrCode}
								<img
									src={totpQrCode}
									alt={t('security.twoFactorQrAlt')}
									width="160"
									height="160"
									class="h-40 w-40 shrink-0 self-center rounded-box bg-base-100 p-1 ring-1 ring-base-content/15 sm:self-start"
								/>
							{/if}
							<div class="flex min-w-0 flex-1 flex-col gap-1">
								<label for="settings-totp-secret" class="text-sm font-medium">{t('security.twoFactorSecret')}</label>
								<code id="settings-totp-secret" class="select-all break-all rounded-box bg-base-200 px-3 py-2 text-sm">{totpSecret}</code>
								{#if totpUri}
									<a href={totpUri} class="link link-primary break-all text-sm">{totpUri}</a>
								{/if}
							</div>
						</div>
						<div class="mt-3 flex flex-col gap-1">
							<label for="settings-totp-code" class="text-sm font-medium">{t('security.twoFactorCode')}</label>
							<input
								id="settings-totp-code"
								type="text"
								inputmode="numeric"
								autocomplete="one-time-code"
								class="input w-full"
								placeholder="123456"
								bind:value={totpCode}
							/>
						</div>
						{#if twoFactorError}
							<div role="alert" class="alert alert-soft alert-error mt-3 text-sm">{t(twoFactorError)}</div>
						{/if}
						<div class="mt-3 flex gap-2">
							<button type="button" class="btn btn-primary" disabled={twoFactorBusy} onclick={() => void enableTwoFactor()}>
								{#if twoFactorBusy}<span class="loading loading-spinner loading-sm" aria-hidden="true"></span>{/if}
								{t('security.twoFactorVerify')}
							</button>
							<button type="button" class="btn" disabled={twoFactorBusy} onclick={cancelTwoFactor}>{t('common.cancel')}</button>
						</div>
					{:else if twoFactorStep === 'recovery'}
						<p class="mt-3 text-sm">{t('security.twoFactorRecoveryHint')}</p>
						<ul class="mt-3 grid grid-cols-1 gap-1 sm:grid-cols-2">
							{#each recoveryCodes as code (code)}
								<li><code class="select-all rounded-box bg-base-200 px-2 py-1 text-sm">{code}</code></li>
							{/each}
						</ul>
						<button type="button" class="btn btn-primary mt-3" onclick={finishTwoFactor}>
							{t('security.twoFactorRecoveryDone')}
						</button>
					{:else if twoFactorStep === 'disabling'}
						<p class="mt-3 text-sm">{t('security.twoFactorDisableHint')}</p>
						<div class="mt-3 flex flex-col gap-1">
							<label for="settings-disable-password" class="text-sm font-medium">{t('security.currentPassword')}</label>
							<input
								id="settings-disable-password"
								type="password"
								class="input w-full"
								autocomplete="current-password"
								bind:value={disablePassword}
							/>
						</div>
						{#if twoFactorError}
							<div role="alert" class="alert alert-soft alert-error mt-3 text-sm">{t(twoFactorError)}</div>
						{/if}
						<div class="mt-3 flex gap-2">
							<button type="button" class="btn btn-primary" disabled={twoFactorBusy} onclick={() => void confirmDisableTwoFactor()}>
								{#if twoFactorBusy}<span class="loading loading-spinner loading-sm" aria-hidden="true"></span>{/if}
								{t('security.twoFactorDisable')}
							</button>
							<button type="button" class="btn" disabled={twoFactorBusy} onclick={cancelTwoFactor}>{t('common.cancel')}</button>
						</div>
					{:else}
						{#if twoFactorEnabled !== null}
							<div class="mt-3 flex items-center gap-3">
								{#if twoFactorStatus}
									<span role="status" class="text-sm text-success">{t(twoFactorStatus)}</span>
								{/if}
								{#if twoFactorEnabled}
									<button
										type="button"
										class="btn"
										onclick={() => {
											twoFactorError = null;
											twoFactorStatus = null;
											twoFactorStep = 'disabling';
										}}
									>
										{t('security.twoFactorDisable')}
									</button>
								{:else}
									<button type="button" class="btn btn-primary" onclick={() => void beginTwoFactor()}>
										{t('security.twoFactorEnable')}
									</button>
								{/if}
							</div>
						{/if}
					{/if}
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
