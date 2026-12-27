<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import CookieNotice from '#lib/components/CookieNotice.svelte';
	import GroupList from '#lib/components/GroupList.svelte';
	import SettingsDialog from '#lib/components/SettingsDialog.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import TwoFactorNotice from '#lib/components/TwoFactorNotice.svelte';
	import UpdateDialog from '#lib/components/UpdateDialog.svelte';
	import { ALL_SEARCH_FIELDS, type GroupCount, type SearchField } from '#lib/contacts.js';
	import { DOCKED_QUERY, GroupListMode } from '#lib/group-list.js';
	import { saveLocale, savedLocale } from '#lib/i18n/cookie.js';
	import { locale, t } from '#lib/i18n/t.js';
	import { SettingsTab } from '#lib/settings.js';
	import { UpdateState } from '#lib/updates.js';
	import { clearUpdates, updateStatus, watchUpdates } from '#lib/update-client.svelte.js';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// The server sets <html lang> (hooks.server.ts); this keeps it right after a change in Settings.
	$effect(() => {
		document.documentElement.lang = locale();
	});

	// A picked language is renewed on every visit, so the browser remembers the last one used (not only for
	// a year after picking it). Renews the cookie's own value, never the page's: a page from the browser
	// cache may be older than the cookie. Without a valid pick the default (French) applies; nothing to renew.
	onMount(() => {
		const saved = savedLocale();
		if (saved) saveLocale(saved);
	});

	/** The signed-in user, or null. */
	const user = $derived(page.data.user);
	/** Settings dialog, shared by the Group list button and the 2FA notice. */
	let settingsDialog = $state<SettingsDialog>();
	/** Update state, watched while someone is signed in (a check starts on login). */
	const update = $derived(updateStatus());
	const showUpdateIcon = $derived(
		update !== null &&
			(update.state === UpdateState.Available ||
				update.state === UpdateState.Downloading ||
				update.state === UpdateState.Ready ||
				update.state === UpdateState.Restarting ||
				(update.state === UpdateState.Error && update.release !== null))
	);
	let updateDialog = $state<UpdateDialog>();

	$effect(() => {
		if (!user) {
			clearUpdates();
			return;
		}
		return watchUpdates();
	});

	function updateLabel(): string {
		switch (update?.state) {
			case UpdateState.Downloading:
				return t('update.downloadingTitle');
			case UpdateState.Ready:
				return t('update.readyTitle');
			case UpdateState.Restarting:
				return t('update.restartingTitle');
			case UpdateState.Error:
				return t('update.errorTitle');
			default:
				return t('update.availableTitle');
		}
	}

	/** Pages that show contacts provide their groups; only those get the Group list. */
	const groups = $derived(page.data.groups as GroupCount[] | undefined);
	const search = $derived((page.data.search as string | undefined) ?? '');
	const searchFields = $derived((page.data.searchFields as SearchField[] | undefined) ?? ALL_SEARCH_FIELDS);

	let groupListMode = $state<GroupListMode>(GroupListMode.Auto);
	const docked = new MediaQuery(DOCKED_QUERY, false);
	const groupListShown = $derived(
		groupListMode === GroupListMode.Open || (groupListMode === GroupListMode.Auto && docked.current)
	);

	function toggleGroupList() {
		if (groupListShown) closeGroupList();
		else groupListMode = docked.current ? GroupListMode.Auto : GroupListMode.Open;
	}

	function closeGroupList() {
		// Smaller screens fall back to Auto (= hidden there), so the drawer doesn't cover the page after a resize.
		groupListMode = docked.current ? GroupListMode.Closed : GroupListMode.Auto;
	}
</script>

<!-- Sticky, so the docked Group list (which starts below it) always lines up with it. -->
<header class="navbar sticky top-0 z-30 min-h-16 gap-1 bg-base-100 shadow-sm">
	{#if groups}
		<button
			type="button"
			class="btn btn-square btn-ghost"
			aria-label={groupListShown ? t('groupList.close') : t('groupList.open')}
			title={groupListShown ? t('groupList.close') : t('groupList.open')}
			aria-controls="group-list"
			aria-expanded={groupListShown}
			onclick={toggleGroupList}
		>
			<svg class="h-6 w-6" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"
				stroke-width="2" stroke-linecap="round" aria-hidden="true">
				<path d="M4 6h16M4 12h16M4 18h16"></path>
			</svg>
		</button>
	{/if}
	<div class="flex-1">
		<a href="/" class="btn btn-ghost text-xl">Xenia</a>
	</div>
	{#if user}
		<div class="dropdown dropdown-end">
			<div
				tabindex="0"
				role="button"
				class="btn btn-circle btn-ghost"
				aria-label={t('header.account')}
				title={t('header.account')}
			>
				<svg class="h-6 w-6" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"
					stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
					<circle cx="12" cy="7" r="4"></circle>
				</svg>
			</div>
			<div
				tabindex="-1"
				class="dropdown-content z-30 my-1 w-64 rounded-box bg-base-100 p-2 shadow-lg ring-1 ring-base-content/10"
			>
				<p class="truncate px-2 py-1 text-sm text-base-content/60" title={user.email}>{user.email}</p>
				<form method="POST" action="?/logout">
					<button class="btn btn-ghost btn-sm w-full justify-start text-error">{t('header.logOut')}</button>
				</form>
			</div>
		</div>
	{/if}
	{#if user && showUpdateIcon}
		<button
			type="button"
			class="btn relative btn-circle btn-ghost"
			aria-label={updateLabel()}
			title={updateLabel()}
			onclick={() => updateDialog?.open()}
		>
			<svg class="h-6 w-6" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"
				stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M12 3v12"></path><path d="m7 10 5 5 5-5"></path><path d="M5 21h14"></path>
			</svg>
			{#if update?.state === UpdateState.Available}
				<span class="absolute top-1 right-1 h-2 w-2 rounded-full bg-primary" aria-hidden="true"></span>
			{/if}
		</button>
	{/if}
	<ThemeToggle />
</header>

{#if groups}
	<GroupList
		{groups}
		{search}
		{searchFields}
		mode={groupListMode}
		onclose={closeGroupList}
		onsettings={() => {
			void settingsDialog?.open();
		}}
	/>
{/if}

<!-- Always centered on the full width: the Group list lies on top and never moves it. -->
<main class="mx-auto w-full max-w-4xl px-4 py-6 md:px-6">
	<TwoFactorNotice
		show={user !== null && page.data.twoFactorEnabled === false && page.data.twoFactorNotice === true}
		onopen={() => {
			void settingsDialog?.open(SettingsTab.Security, true);
		}}
	/>
	{@render children()}
</main>

<CookieNotice show={page.data.cookieNotice === true} />
{#if user}
	<SettingsDialog bind:this={settingsDialog} />
	<UpdateDialog bind:this={updateDialog} />
{/if}
