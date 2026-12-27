<script lang="ts">
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { untrack, tick } from 'svelte';
	import {
		ALL_SEARCH_FIELDS,
		ActionOutcome,
		SEARCH_FIELDS,
		SEARCH_MAX_LENGTH,
		formatSearchFields,
		groupKey,
		normalizeSearch,
		normalizeSearchFields,
		type ContactChange,
		type SearchField
	} from '#lib/contacts.js';
	import { pageAction } from '#lib/forms.js';
	import type { MessageKey } from '#lib/i18n/index.js';
	import { t } from '#lib/i18n/t.js';
	import ContactFormDialog from '#lib/components/ContactFormDialog.svelte';
	import GroupSection from '#lib/components/GroupSection.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// Copy of `form`: SvelteKit clears it on navigation, and the Undo button must survive a search.
	// svelte-ignore state_referenced_locally
	let notice = $state(form);
	$effect.pre(() => {
		if (form) notice = form;
	});

	/** The mounted group sections by groupKey, to remove/reload rows after delete and undo. */
	const sections: Record<string, GroupSection> = $state({});

	let newContactDialog: ContactFormDialog;
	/** The last created contact, for the "View" button in the "Contact added." banner. */
	let created = $state<ContactChange | null>(null);

	/** After a create or edit: make the changed group(s) show the contact in its (new) place. */
	function onContactChanged(change: ContactChange) {
		const newKey = groupKey(change.groupName);
		const oldKey = change.previousGroupName ? groupKey(change.previousGroupName) : newKey;
		// A moved contact disappears from its old section; the section is gone when the contact was its last.
		if (oldKey !== newKey) sections[oldKey]?.remove(change.id);
		// An existing section reloads; a brand-new group loads itself once it is rendered.
		sections[newKey]?.reload();
	}

	/** The "View" button: scroll to the new contact and open its details. */
	async function viewCreated() {
		if (!created) return;
		const key = groupKey(created.groupName);
		if (!sections[key]) {
			// The new contact's group is hidden by the active search; clear it so the section appears.
			searchText = '';
			await applySearch('');
			await tick(); // let the new section mount before revealing
		}
		await sections[key]?.reveal(created.id);
	}

	const groupKeys = $derived(new Set(data.groups.map((group) => groupKey(group.name))));
	/** True while an Undo request is running: the button is disabled so a double tap can't restore twice. */
	let restoring = $state(false);

	// The search lives in the URL (?q=…), so reload/back keep it; applied shortly after typing stops.
	// Which fields it matches lives there too (?f=group,label; omitted for all fields).
	const SEARCH_DELAY_MS = 250;
	// svelte-ignore state_referenced_locally
	let searchText = $state(data.search);
	// svelte-ignore state_referenced_locally
	let selectedFields = $state<SearchField[]>([...data.searchFields]);
	/** Whether the search filter menu is open. */
	let filterOpen = $state(false);
	/** The filter menu and its summary button (to return focus to after closing it). */
	let filterMenu: HTMLElement;
	let filterSummary: HTMLElement;
	let searchInput: HTMLInputElement;
	let searchBar: HTMLElement;
	let results: HTMLElement;
	/** Debounce timer; undefined while idle. */
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	/** Key (search + fields) in flight; undefined when none. */
	let loadingKey: string | undefined;
	/** Monotonic counter for ignoring stale responses. */
	let searchRequests = 0;

	const SEARCH_FIELD_LABELS: Record<SearchField, MessageKey> = {
		group: 'field.group',
		label: 'field.label',
		phone: 'field.phoneNumber',
		subgroup: 'field.subgroup',
		description: 'field.description'
	};
	const filterActive = $derived(selectedFields.length > 0 && selectedFields.length < SEARCH_FIELDS.length);

	/** Identifies a search and its fields, to skip/ignore work that changed before it finished. */
	function searchKey(search: string, fields: readonly SearchField[]): string {
		return `${search}\n${formatSearchFields(fields)}`;
	}

	/** Syncs the box and filter to the search the list shows (normalized). */
	function showAppliedSearch() {
		if (normalizeSearch(searchText) !== data.search) searchText = data.search;
		if (formatSearchFields(selectedFields) !== formatSearchFields(data.searchFields)) {
			selectedFields = [...data.searchFields];
		}
	}

	// Follow searches changed outside the box (back, link), unless one is in flight or typing hasn't paused.
	$effect(() => {
		void data.search;
		void data.searchFields;
		untrack(() => {
			if (loadingKey === undefined && searchTimer === undefined) showAppliedSearch();
		});
	});

	async function applySearch(text: string, fields: readonly SearchField[] = selectedFields) {
		clearTimeout(searchTimer);
		searchTimer = undefined;
		const search = normalizeSearch(text);
		const searchFields = normalizeSearchFields(fields);
		const key = searchKey(search, searchFields);
		// Compare with the search in flight, not the one shown: clearing while "bern" loads must still load
		// the empty search, or "bern" arrives after all.
		if (key === (loadingKey ?? searchKey(data.search, data.searchFields))) return;

		const url = new URL(page.url.href); // page.url is read-only
		if (search) url.searchParams.set('q', search);
		else url.searchParams.delete('q');
		const fieldsParam = formatSearchFields(searchFields);
		if (fieldsParam) url.searchParams.set('f', fieldsParam);
		else url.searchParams.delete('f');
		url.hash = ''; // drop a #group-… left by a Group list jump, so reload doesn't scroll to it

		const request = ++searchRequests;
		loadingKey = key;
		let arrived = false;
		try {
			// replace: no history entry per search. reset:false keeps focus and scroll (showFirstResults fixes the scroll).
			await goto(url, { replace: true, reset: false });
			arrived = true;
		} catch {
			// Overtaken by another navigation (e.g. back button).
		}
		if (request !== searchRequests) return; // a newer search is loading: it finishes up
		loadingKey = undefined;
		if (searchTimer === undefined) showAppliedSearch();
		if (arrived) showFirstResults();
	}

	/** Adds or removes one field from the search filter and applies it right away. */
	function toggleField(field: SearchField, checked: boolean) {
		const next = new Set(selectedFields);
		if (checked) next.add(field);
		else next.delete(field);
		// Clearing every field is the "all fields" default. Keep [] in the menu (all unchecked) so the
		// last checkbox stays unchecked; applying the search normalizes [] to all fields.
		selectedFields = next.size === 0 ? [] : normalizeSearchFields([...next]);
		// The field filter only narrows an active search; without one there is nothing to re-query.
		if (data.search) applySearch(searchText, selectedFields);
	}

	/** Closes the filter menu on a click/tap outside it, including non-focusable areas. */
	function closeFilterOnOutsidePointer(event: PointerEvent) {
		if (filterOpen && filterMenu && event.target instanceof Node && !filterMenu.contains(event.target)) {
			filterOpen = false;
		}
	}

	/** Back to searching every field. */
	function selectAllFields() {
		selectedFields = [...ALL_SEARCH_FIELDS];
		// Only re-query when a search is active (see toggleField).
		if (data.search) applySearch(searchText, selectedFields);
		filterOpen = false;
		filterSummary?.focus(); // the menu closes under the button, so restore focus to the summary
	}

	/** After a new search, scroll the list's start just below the search bar so results begin at the first match. */
	function showFirstResults() {
		const hidden = searchBar.getBoundingClientRect().bottom - results.getBoundingClientRect().top;
		if (hidden > 1) window.scrollBy(0, -hidden);
	}

	function searchLater() {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => applySearch(searchText), SEARCH_DELAY_MS);
	}

	function clearSearch() {
		searchText = '';
		applySearch('', selectedFields);
		searchInput.focus();
	}
</script>

<svelte:head>
	<title>{t('phonebook.title')} · Xenia</title>
</svelte:head>

<svelte:window onpointerdown={closeFilterOnOutsidePointer} />

<div class="mx-auto max-w-xl md:max-w-none">
	<div class="mb-2 flex items-center justify-between gap-3">
		<div>
			<h1 class="text-2xl font-bold">{t('phonebook.title')}</h1>
			<p id="contact-count" class="text-sm text-base-content/60">
				{#if data.search}
					{t('phonebook.matchCount', { matches: data.matches, count: data.total })}
				{:else}
					{t('phonebook.count', { count: data.total })}
				{/if}
			</p>
		</div>
		<button type="button" class="btn btn-primary" onclick={() => newContactDialog.open()}>{t('phonebook.new')}</button>
	</div>

	{#if notice?.outcome === ActionOutcome.Deleted}
		<div role="status" class="mb-4 alert flex items-center justify-between alert-soft alert-success">
			<span>{t('notice.deleted')}</span>
			<form
				method="POST"
				action={pageAction(page.url, 'restore')}
				use:enhance={({ cancel }) => {
					// One restore at a time: a double tap would send a second request whose "can't restore"
					// answer arrives last and replaces "Contact restored.".
					if (restoring) {
						cancel();
						return;
					}
					restoring = true;
					return async ({ result, update }) => {
						try {
							const restoredGroup =
								result.type === 'success' && result.data?.outcome === ActionOutcome.Restored
									? groupKey((result.data.restored as { groupName: string }).groupName)
									: undefined;
							const reloadSection = restoredGroup !== undefined && groupKeys.has(restoredGroup);
							await update({ navigate: false }); // keep the current page (its search may have changed)
							// A new section loads itself; an existing one reloads so the contact reappears in its place.
							if (reloadSection) sections[restoredGroup].reload();
						} finally {
							restoring = false;
						}
					};
				}}
			>
				<input type="hidden" name="token" value={notice.undoToken} />
				<button class="btn btn-sm btn-success" disabled={restoring}>{t('notice.undo')}</button>
			</form>
		</div>
	{:else if notice?.outcome === ActionOutcome.Restored}
		<div role="status" class="mb-4 alert alert-soft alert-success">{t('notice.restored')}</div>
	{:else if notice?.outcome === ActionOutcome.RestoreFailed}
		<div role="alert" class="mb-4 alert alert-soft alert-warning">{t('notice.restoreFailed')}</div>
	{:else if notice?.outcome === ActionOutcome.Created}
		<div role="status" class="mb-4 alert flex items-center justify-between alert-soft alert-success">
			<span>{t('notice.created')}</span>
			{#if created}
				<button class="btn btn-sm btn-success" onclick={viewCreated}>{t('notice.view')}</button>
			{/if}
		</div>
	{:else if notice?.outcome === ActionOutcome.Updated}
		<div role="status" class="mb-4 alert alert-soft alert-success">{t('notice.updated')}</div>
	{/if}

	<!-- Searches group, label, subgroup, phone (separator-insensitive) and description; the filter limits fields. -->
	<div bind:this={searchBar} class="sticky top-16 z-20 -mx-1 flex items-start gap-2 bg-base-200 px-1 py-2">
		<label class="input flex-1 border-base-content/20 bg-base-100">
			<svg class="h-5 w-5 opacity-60" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
				stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
				<circle cx="11" cy="11" r="7"></circle>
				<path d="m20 20-3.5-3.5"></path>
			</svg>
			<input
				bind:this={searchInput}
				bind:value={searchText}
				type="search"
				placeholder={t('phonebook.search')}
				aria-label={t('phonebook.search')}
				maxlength={SEARCH_MAX_LENGTH}
				autocomplete="off"
				oninput={searchLater}
				onkeydown={(event) => {
					if (event.key === 'Enter') applySearch(searchText);
					if (event.key === 'Escape' && searchText) {
						event.preventDefault();
						clearSearch();
					}
				}}
			/>
			{#if searchText}
				<button type="button" class="btn btn-circle btn-ghost btn-xs" aria-label={t('phonebook.clearSearch')} onclick={clearSearch}>
					<svg class="h-4 w-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"
						stroke-width="2" stroke-linecap="round" aria-hidden="true">
						<path d="M6 6l12 12M18 6L6 18"></path>
					</svg>
				</button>
			{/if}
		</label>

		<!-- Focus dropdown: checkboxes pick which fields the search matches; clearing them all searches all fields. -->
		<details
			bind:this={filterMenu}
			bind:open={filterOpen}
			class="dropdown dropdown-end"
			onfocusout={(event) => {
				const next = event.relatedTarget as Node | null;
				// Clicking a <label> can briefly blur the menu before toggling its checkbox (Firefox doesn't
				// focus the checkbox), so only close when focus moves to another control outside the menu.
				if (next && next !== document.body && !event.currentTarget.contains(next)) filterOpen = false;
			}}
		>
			<summary
				bind:this={filterSummary}
				class={[
					'btn btn-square border-base-content/20 bg-base-100',
					filterActive && 'border-primary text-primary'
				]}
				aria-label={t('phonebook.searchFilter')}
				title={t('phonebook.searchFilter')}
			>
				<svg class="h-5 w-5" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
					stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M3 5h18l-7 8v6l-4 2v-8Z"></path>
				</svg>
			</summary>
			<div class="dropdown-content z-30 mt-1 w-56 rounded-box bg-base-100 p-2 shadow-lg ring-1 ring-base-content/10">
				<p class="px-2 py-1 text-xs font-semibold tracking-wide text-base-content/60 uppercase">{t('phonebook.searchIn')}</p>
				<div class="flex flex-col">
					{#each SEARCH_FIELDS as field (field)}
						<label class="flex cursor-pointer items-center gap-2 rounded-field px-2 py-1.5 text-sm hover:bg-base-200">
							<input
								type="checkbox"
								class="checkbox checkbox-sm checkbox-primary"
								checked={selectedFields.includes(field)}
								onchange={(event) => toggleField(field, event.currentTarget.checked)}
							/>
							<span>{t(SEARCH_FIELD_LABELS[field])}</span>
						</label>
					{/each}
				</div>
				<button type="button" class="btn mt-1 w-full btn-ghost btn-sm" onclick={selectAllFields}>{t('phonebook.searchAll')}</button>
			</div>
		</details>
	</div>

	<!-- Bound for showFirstResults to measure. -->
	<div bind:this={results}>
		{#if data.total === 0}
			<div class="rounded-box bg-base-100 p-10 text-center text-base-content/60 shadow-sm">{t('phonebook.empty')}</div>
		{:else if data.groups.length === 0}
			<div class="rounded-box bg-base-100 p-10 text-center shadow-sm">
				<p class="text-base-content/60">{t('phonebook.noMatches', { search: data.search })}</p>
				<button type="button" class="btn mt-4 btn-sm" onclick={clearSearch}>{t('phonebook.clearSearch')}</button>
			</div>
		{:else}
			<!-- No overflow clipping: row menus must stick out. -->
			<div class="rounded-box bg-base-100 shadow-sm">
				<div class="hidden grid-cols-[2rem_1.5fr_minmax(11rem,1fr)_1.5fr_2rem] gap-4 border-b border-base-content/10 px-4 py-3 text-sm font-semibold text-base-content/60 md:grid">
					<span></span><span>{t('field.label')}</span><span>{t('field.phoneNumber')}</span
					><span>{t('field.description')}</span><span class="sr-only">{t('phonebook.options')}</span>
				</div>

				<!-- Keyed on group, search and fields: a new search gets fresh sections that load only matching contacts. -->
				{#each data.groups as group, i (`${groupKey(group.name)}\n${data.search}\n${formatSearchFields(data.searchFields)}`)}
					<GroupSection
						bind:this={sections[groupKey(group.name)]}
						name={group.name}
						count={group.count}
						first={i === 0}
						search={data.search}
						searchFields={data.searchFields}
						groupNames={data.groupNames}
						onchanged={onContactChanged}
					/>
				{/each}
			</div>
		{/if}
	</div>
</div>

<ContactFormDialog
	bind:this={newContactDialog}
	groupNames={data.groupNames}
	onchanged={(change) => {
		created = change;
		onContactChanged(change);
	}}
/>
