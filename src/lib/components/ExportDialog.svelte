<script lang="ts">
	// Export the phone book (or a filtered subset) as Excel, CSV or PDF.
	// A web page can't choose a folder freely: the file goes to Downloads.
	import {
		ALL_SEARCH_FIELDS,
		SEARCH_FIELDS,
		SEARCH_MAX_LENGTH,
		formatSearchFields,
		normalizeSearch,
		normalizeSearchFields,
		type SearchField
	} from '#lib/contacts.js';
	import { EXPORT_FORMAT_LABELS, ExportFormat } from '#lib/export.js';
	import type { MessageKey } from '#lib/i18n/index.js';
	import { t } from '#lib/i18n/t.js';

	let {
		search = '',
		searchFields = ALL_SEARCH_FIELDS
	}: {
		/** The list page's current search and field filter, used when the dialog opens. */
		search?: string;
		searchFields?: readonly SearchField[];
	} = $props();

	let dialog: HTMLDialogElement;
	let format = $state<ExportFormat>(ExportFormat.Excel);
	let searchText = $state('');
	let selectedFields = $state<SearchField[]>([...ALL_SEARCH_FIELDS]);
	let exporting = $state(false);
	let failed = $state(false);

	const SEARCH_FIELD_LABELS: Record<SearchField, MessageKey> = {
		group: 'field.group',
		label: 'field.label',
		phone: 'field.phoneNumber',
		subgroup: 'field.subgroup',
		description: 'field.description'
	};

	export function open() {
		failed = false;
		// Start from the list's current search/filter; the user can still change or clear it here.
		searchText = search;
		selectedFields = [...searchFields];
		dialog.showModal();
	}

	function toggleField(field: SearchField, checked: boolean) {
		const next = new Set(selectedFields);
		if (checked) next.add(field);
		else next.delete(field);
		selectedFields = normalizeSearchFields([...next]);
	}

	function selectAllFields() {
		selectedFields = [...ALL_SEARCH_FIELDS];
	}

	function filenameFromDisposition(header: string | null): string {
		const match = header?.match(/filename="?([^";]+)"?/i);
		return match?.[1] ?? `xenia-phonebook.${format}`;
	}

	async function exportFile() {
		if (exporting) return;
		exporting = true;
		failed = false;
		try {
			// Pass the browser's timezone so "Added" dates and the filename match what the user sees here.
			const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
			const query = new URLSearchParams({ format });
			if (timeZone) query.set('tz', timeZone);
			// Same filter parameters as the list page: ?q=… and ?f=… (omitted for all fields).
			const text = normalizeSearch(searchText);
			if (text) query.set('q', text);
			const fields = formatSearchFields(selectedFields);
			if (fields) query.set('f', fields);
			const response = await fetch(`/contacts/export?${query}`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: '{}',
				cache: 'no-store'
			});
			if (response.status === 401) {
				window.location.assign('/login');
				return;
			}
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const blob = await response.blob();
			const url = URL.createObjectURL(blob);
			const link = document.createElement('a');
			link.href = url;
			link.download = filenameFromDisposition(response.headers.get('content-disposition'));
			document.body.append(link);
			link.click();
			link.remove();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
			dialog.close();
		} catch {
			failed = true;
		} finally {
			exporting = false;
		}
	}
</script>

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="export-title">
	<div class="modal-box">
		<h3 id="export-title" class="text-lg font-bold">{t('export.title')}</h3>
		<p class="mt-1 text-sm text-base-content/60">{t('export.intro')}</p>

		<fieldset class="fieldset mt-4">
			<legend class="fieldset-legend">{t('export.format')}</legend>
			{#each Object.values(ExportFormat) as option (option)}
				<label class="flex cursor-pointer items-center gap-3 py-1">
					<input type="radio" name="export-format" class="radio radio-sm" value={option} bind:group={format} />
					<span>{EXPORT_FORMAT_LABELS[option]}</span>
				</label>
			{/each}
		</fieldset>

		<!-- Same filter as the list page: a search text and the fields it matches; all contacts when empty. -->
		<details class="collapse collapse-arrow mt-4 rounded-box border border-base-content/10 bg-base-200/40">
			<summary class="collapse-title text-sm font-medium">{t('export.advancedOptions')}</summary>
			<div class="collapse-content">
				<fieldset class="fieldset">
					<legend class="fieldset-legend">{t('phonebook.searchFilter')}</legend>
					<label class="input w-full border-base-content/20 bg-base-100">
						<svg class="h-5 w-5 opacity-60" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
							stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
							<circle cx="11" cy="11" r="7"></circle>
							<path d="m20 20-3.5-3.5"></path>
						</svg>
						<input
							bind:value={searchText}
							type="search"
							placeholder={t('phonebook.search')}
							aria-label={t('phonebook.search')}
							maxlength={SEARCH_MAX_LENGTH}
							autocomplete="off"
							onkeydown={(event) => {
								if (event.key === 'Enter') void exportFile();
							}}
						/>
					</label>
					<div class="mt-2 flex flex-col">
						{#each SEARCH_FIELDS as field (field)}
							<label class="flex cursor-pointer items-center gap-2 rounded-field px-2 py-1.5 text-sm hover:bg-base-200">
								<input
									type="checkbox"
									class="checkbox checkbox-sm checkbox-primary"
									checked={selectedFields.includes(field)}
									disabled={selectedFields.length === 1 && selectedFields.includes(field)}
									onchange={(event) => toggleField(field, event.currentTarget.checked)}
								/>
								<span>{t(SEARCH_FIELD_LABELS[field])}</span>
							</label>
						{/each}
					</div>
					<button type="button" class="btn mt-1 w-full btn-ghost btn-sm" onclick={selectAllFields}>{t('phonebook.searchAll')}</button>
				</fieldset>
			</div>
		</details>

		{#if failed}
			<div role="alert" class="mt-4 alert alert-soft alert-error text-sm">{t('error.generic')}</div>
		{/if}

		<div class="modal-action">
			<form method="dialog"><button class="btn">{t('common.close')}</button></form>
			<button
				type="button"
				class="btn btn-primary"
				disabled={exporting}
				onclick={() => void exportFile()}
			>
				{#if exporting}
					<span class="loading loading-spinner loading-sm" aria-hidden="true"></span>
				{/if}
				{t('export.submit', { format: EXPORT_FORMAT_LABELS[format] })}
			</button>
		</div>
	</div>
	<!-- Clicking beside the dialog closes it (mouse/touch only; keyboard users have Esc and the visible button). -->
	<form method="dialog" class="modal-backdrop"><button tabindex="-1" aria-hidden="true">{t('common.close')}</button></form>
</dialog>
