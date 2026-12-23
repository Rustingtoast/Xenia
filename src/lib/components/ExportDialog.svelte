<script lang="ts">
	// Export the phone book. Excel downloads the signed-in user's contacts as .xlsx or .csv; PDF is
	// still a placeholder. A web page can't choose a folder freely: the file goes to Downloads.
	import { EXPORT_FORMAT_LABELS, ExportFormat } from '#lib/export.js';
	import { t } from '#lib/i18n/t.js';

	let dialog: HTMLDialogElement;
	let format = $state<ExportFormat>(ExportFormat.Excel);
	let exporting = $state(false);
	let failed = $state(false);

	export function open() {
		failed = false;
		dialog.showModal();
	}

	function filenameFromDisposition(header: string | null): string {
		const match = header?.match(/filename="?([^";]+)"?/i);
		return match?.[1] ?? `xenia-phonebook.${format}`;
	}

	const supported = $derived(format !== ExportFormat.Pdf);

	async function exportFile() {
		if (!supported || exporting) return;
		exporting = true;
		failed = false;
		try {
			// Pass the browser's timezone so "Added" dates and the filename match what the user sees here.
			const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
			const query = new URLSearchParams({ format });
			if (timeZone) query.set('tz', timeZone);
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

		<fieldset class="fieldset mt-2">
			<legend class="fieldset-legend">{t('export.saveTo')}</legend>
			<div class="join w-full">
				<input type="text" class="input join-item w-full" value={t('export.downloads')} readonly aria-label={t('export.saveLocation')} />
				<button type="button" class="btn join-item" disabled title={t('common.comingSoon')}>{t('export.choose')}</button>
			</div>
			<p class="label">{t('export.chooseLater')}</p>
		</fieldset>

		{#if format === ExportFormat.Pdf}
			<div role="note" class="mt-4 alert alert-soft alert-info text-sm">{t('export.notAvailable')}</div>
		{/if}
		{#if failed}
			<div role="alert" class="mt-4 alert alert-soft alert-error text-sm">{t('error.generic')}</div>
		{/if}

		<div class="modal-action">
			<form method="dialog"><button class="btn">{t('common.close')}</button></form>
			<button
				type="button"
				class="btn btn-primary"
				disabled={!supported || exporting}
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
