<script lang="ts">
	// One phonebook row with its ⋮ menu, dialogs and drag handle. Every line truncates to a fixed height,
	// matching --contact-row-height in app.css (lazy-loading placeholders rely on it).
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { ALL_SEARCH_FIELDS, type Contact, type ContactChange, type SearchField } from '#lib/contacts.js';
	import { pageAction } from '#lib/forms.js';
	import { t } from '#lib/i18n/t.js';
	import ContactDetailsDialog from './ContactDetailsDialog.svelte';
	import ContactFormDialog from './ContactFormDialog.svelte';
	import Highlight from './Highlight.svelte';

	let {
		contact,
		search = '',
		searchFields = ALL_SEARCH_FIELDS,
		groupNames = [],
		dragged = false,
		dropPreview = null,
		ondeleted,
		onchanged,
		ondragstart,
		ondragover,
		ondrop,
		ondragend
	}: {
		contact: Contact;
		search?: string;
		searchFields?: readonly SearchField[];
		groupNames?: string[];
		/** This row is the one being dragged (dimmed while dragging). */
		dragged?: boolean;
		/** Where the drop would land relative to this row, or null when it is not the drop target. */
		dropPreview?: 'before' | 'after' | null;
		ondeleted: (id: number) => void;
		onchanged: (change: ContactChange) => void;
		ondragstart: (event: DragEvent) => void;
		ondragover: (event: DragEvent) => void;
		ondrop: (event: DragEvent) => void;
		ondragend: () => void;
	} = $props();

	let dropdown: HTMLDivElement;
	let menu: HTMLUListElement;
	let dialog: HTMLDialogElement;
	let detailsDialog: ContactDetailsDialog;
	let el: HTMLLIElement;
	let editDialog: ContactFormDialog;

	// A click anywhere on the entry opens the details, unless it was on something with its own job:
	// the ⋮ menu, a button, the drag handle, or inside one of the row's dialogs.
	function openDetailsFromRow(event: MouseEvent) {
		if ((event.target as Element).closest('a, button, [role="button"], [draggable="true"], .dropdown, dialog')) return;
		detailsDialog.open();
	}

	/** Scroll this row into view and open its details (the "View" button after creating a contact). */
	export function reveal() {
		el.scrollIntoView({ block: 'center' });
		detailsDialog.open();
	}

	// Open the menu upward when there isn't room below (last rows on screen).
	function placeMenu() {
		const below = window.innerHeight - dropdown.getBoundingClientRect().bottom;
		dropdown.classList.toggle('dropdown-top', below < menu.offsetHeight + 16);
	}

	function confirmDelete() {
		// Drop focus from the ⋮ menu first, so the focus-based dropdown closes behind the dialog.
		(document.activeElement as HTMLElement | null)?.blur();
		dialog.showModal();
	}

	function openEdit() {
		// Same as confirmDelete: close the focus-based dropdown before the dialog opens.
		(document.activeElement as HTMLElement | null)?.blur();
		editDialog.open();
	}

	// The details dialog's edit button: switch from viewing to editing.
	function editFromDetails() {
		detailsDialog.close();
		editDialog.open();
	}
</script>

<!-- Click is a convenience; keyboard/screen-reader users have the details button below. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<li
	id="contact_{contact.id}"
	bind:this={el}
	class={[
		'relative flex cursor-pointer items-center gap-2 border-t border-base-content/5 px-2 py-3 transition-colors hover:bg-base-200/50 md:grid md:grid-cols-[2rem_1.5fr_minmax(11rem,1fr)_1.5fr_2rem] md:gap-4 md:px-4',
		dragged && 'opacity-50'
	]}
	onclick={openDetailsFromRow}
	ondragover={ondragover}
	ondrop={ondrop}
>
	{#if dropPreview}
		<!-- Drop preview: a line above (insert before) or below (insert after) this row. -->
		<span
			class={[
				'pointer-events-none absolute inset-x-0 h-0.5 rounded-full bg-primary',
				dropPreview === 'before' ? 'top-0' : 'bottom-0'
			]}
			aria-hidden="true"
		></span>
	{/if}
	<!-- Drag handle: reorders rows within their subgroup. -->
	<button
		type="button"
		draggable="true"
		class="cursor-grab touch-none border-0 bg-transparent p-0 text-base-content/30 select-none hover:text-base-content/60"
		title={t('contact.reorder')}
		aria-label={t('contact.reorder')}
		ondragstart={ondragstart}
		ondragend={ondragend}
	>
		<svg class="h-5 w-5" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
			<circle cx="9" cy="5" r="1.5"></circle><circle cx="15" cy="5" r="1.5"></circle>
			<circle cx="9" cy="12" r="1.5"></circle><circle cx="15" cy="12" r="1.5"></circle>
			<circle cx="9" cy="19" r="1.5"></circle><circle cx="15" cy="19" r="1.5"></circle>
		</svg>
	</button>

	<!-- md+ turns these into the Label | Phone | Description columns. -->
	<div class="flex min-w-0 flex-1 flex-col md:contents">
		<span
			class="truncate text-lg leading-7 font-semibold tabular-nums md:order-2 md:font-mono md:text-base md:font-normal"
			data-field="phone-number"><Highlight text={contact.phoneNumber} {search} field="phone" fields={searchFields} phoneNumber /></span
		>
		<span
			class="min-w-0 truncate text-sm leading-6 text-base-content/70 md:order-1 md:text-base md:font-semibold md:text-base-content"
			data-field="label"><Highlight text={contact.label} {search} field="label" fields={searchFields} /></span
		>
		<!-- Also the details button for keyboard/screen-reader users. -->
		<button
			type="button"
			class={[
				'block w-full min-w-0 cursor-pointer truncate text-left text-xs leading-5 md:order-3 md:text-sm',
				contact.description ? 'text-base-content/55' : 'text-base-content/35 italic'
			]}
			aria-haspopup="dialog"
			aria-label={t('contact.detailsFor', {
				phoneNumber: contact.phoneNumber,
				description: contact.description || t('contact.noDescription')
			})}
			title={t('contact.showDetails')}
			onclick={() => detailsDialog.open()}
			>{#if contact.description}<Highlight text={contact.description} {search} field="description" fields={searchFields} />{:else}{t('contact.noDescription')}{/if}</button
		>
	</div>

	<!-- Focus dropdown: a div (not <button>) because Safari doesn't focus buttons on click. -->
	<div class="dropdown dropdown-end focus-within:z-40 md:order-4" bind:this={dropdown}>
		<div
			tabindex="0"
			role="button"
			class="btn btn-square btn-ghost btn-sm"
			aria-label={t('contact.optionsFor', { phoneNumber: contact.phoneNumber })}
			title={t('phonebook.options')}
			onfocus={placeMenu}
		>
			<svg class="h-5 w-5" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
				<circle cx="12" cy="5" r="2"></circle><circle cx="12" cy="12" r="2"></circle><circle cx="12" cy="19" r="2"></circle>
			</svg>
		</div>
		<ul
			tabindex="-1"
			bind:this={menu}
			class="dropdown-content menu z-30 my-1 w-40 rounded-box bg-base-100 p-2 shadow-lg ring-1 ring-base-content/10"
		>
			<li>
				<button type="button" onclick={openEdit}>
					<svg class="h-4 w-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"
						stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"></path>
					</svg>
					{t('common.edit')}
				</button>
			</li>
			<li>
				<button type="button" class="text-error" onclick={confirmDelete}>
					<svg class="h-4 w-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"
						stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M3 6h18"></path><path d="M8 6V4h8v2"></path><path d="M19 6l-1 14H6L5 6"></path>
					</svg>
					{t('common.delete')}
				</button>
			</li>
		</ul>
	</div>

	<!-- Bottom sheet on phones, centered dialog on larger screens. -->
	<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="contact_{contact.id}_delete_title">
		<div class="modal-box">
			<h3 id="contact_{contact.id}_delete_title" class="text-lg font-bold">{t('contact.deleteTitle')}</h3>
			<p class="py-4">
				<span class="font-medium">{contact.phoneNumber}</span>
				<span class="text-base-content/60">· {contact.groupName} · {contact.label}</span>
				<br />
				<span class="text-sm text-base-content/60">{t('contact.deleteWarning')}</span>
			</p>
			<div class="modal-action">
				<form method="dialog"><button class="btn">{t('common.cancel')}</button></form>
				<form
					method="POST"
					action={pageAction(page.url, 'delete')}
					use:enhance={() =>
						async ({ result, update }) => {
							dialog.close();
							// Shows the banner (with Undo) and refreshes the counts. The form keeps the page's search
							// (pageAction), so the answer lands here. navigate: false handles a search that changed
							// while the request ran: the answer belongs to the page as it is now.
							await update({ navigate: false });
							if (result.type === 'success') ondeleted(contact.id);
						}}
				>
					<input type="hidden" name="id" value={contact.id} />
					<button class="btn btn-error">{t('common.delete')}</button>
				</form>
			</div>
		</div>
		<!-- Clicking beside the dialog closes it (mouse/touch only; keyboard users have Esc and the visible button). -->
		<form method="dialog" class="modal-backdrop"><button tabindex="-1" aria-hidden="true">{t('common.close')}</button></form>
	</dialog>

	<ContactDetailsDialog bind:this={detailsDialog} {contact} {search} {searchFields} onedit={editFromDetails} />
	<ContactFormDialog bind:this={editDialog} {contact} {groupNames} {onchanged} />
</li>
