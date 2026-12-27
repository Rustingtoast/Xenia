<script lang="ts">
	// The create/edit contact dialog. Posts to the `create` or `update` action, shows validation
	// errors inline and, on success, asks the page to refresh the list around the contact.
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import type { Contact, ContactChange, CustomField } from '#lib/contacts.js';
	import { pageAction } from '#lib/forms.js';
	import type { Translatable } from '#lib/i18n/index.js';
	import { t } from '#lib/i18n/t.js';
	import type { ContactInput, ValidationErrors } from '#lib/server/contacts.js';

	let {
		contact = null,
		groupNames = [],
		onchanged
	}: { contact?: Contact | null; groupNames?: string[]; onchanged: (change: ContactChange) => void } = $props();

	let dialog: HTMLDialogElement;
	let opened = $state(false);
	let saving = $state(false);

	let groupName = $state('');
	let subgroup = $state('');
	let label = $state('');
	let phoneNumber = $state('');
	let description = $state('');
	let fields = $state<CustomField[]>([]);
	let errors = $state<ValidationErrors>({});

	// Every field id is unique per dialog, so the create dialog and each row's edit dialog never collide.
	const idPrefix = $derived(contact ? `edit-${contact.id}` : 'new-contact');

	export async function open() {
		groupName = contact?.groupName ?? '';
		subgroup = contact?.subgroup ?? '';
		label = contact?.label ?? '';
		phoneNumber = contact?.phoneNumber ?? '';
		description = contact?.description ?? '';
		fields = contact ? contact.fields.map((field) => ({ ...field })) : [];
		errors = {};
		opened = true;
		await tick(); // the form must be there first: showModal() focuses the first input
		dialog.showModal();
	}

	function addField() {
		fields = [...fields, { name: '', value: '' }];
	}

	function removeField(index: number) {
		fields = fields.filter((_, i) => i !== index);
	}

	function messages(field: keyof ContactInput): Translatable[] {
		return errors[field] ?? [];
	}
</script>

<dialog
	bind:this={dialog}
	class="modal modal-bottom sm:modal-middle"
	aria-labelledby={contact ? `${idPrefix}-title` : 'new-contact-title'}
>
	{#if opened}
		<form
			method="POST"
			action={pageAction(page.url, contact ? 'update' : 'create')}
			use:enhance={() => {
				saving = true;
				return async ({ result, update }) => {
					saving = false;
					if (result.type === 'failure') {
						// Keep the dialog open and show what was wrong; the fields keep what was typed.
						errors = (result.data?.errors as ValidationErrors | undefined) ?? {};
						return;
					}
					if (result.type !== 'success') return; // redirect/error: nothing to refresh
					const change = result.data?.change as ContactChange | undefined;
					dialog.close();
					await update({ navigate: false }); // refresh groups/counts, keep the search
					if (change) onchanged(change);
				};
			}}
			class="modal-box"
		>
			{#if contact}
				<input type="hidden" name="id" value={contact.id} />
			{/if}
			<h3 id={contact ? `${idPrefix}-title` : 'new-contact-title'} class="text-lg font-bold">
				{contact ? t('contactForm.editTitle') : t('contactForm.newTitle')}
			</h3>

			<div class="mt-4 flex flex-col gap-4">
				<div class="flex flex-col gap-1">
					<label for={`${idPrefix}-group`} class="text-sm font-medium">{t('field.group')}</label>
					<input
						id={`${idPrefix}-group`}
						name="groupName"
						type="text"
						class="input w-full"
						list={`${idPrefix}-groups`}
						bind:value={groupName}
						maxlength="100"
						placeholder={t('contactForm.groupPlaceholder')}
						aria-invalid={messages('groupName').length > 0}
					/>
					<datalist id={`${idPrefix}-groups`}>
						{#each groupNames as suggestion (suggestion)}
							<option value={suggestion}></option>
						{/each}
					</datalist>
					{#each messages('groupName') as message}<p class="text-sm text-error">{t(message)}</p>{/each}
				</div>

				<div class="flex flex-col gap-1">
					<label for={`${idPrefix}-subgroup`} class="text-sm font-medium">{t('field.subgroup')}</label>
					<input
						id={`${idPrefix}-subgroup`}
						name="subgroup"
						type="text"
						class="input w-full"
						bind:value={subgroup}
						maxlength="100"
						placeholder={t('contactForm.subgroupPlaceholder')}
						aria-invalid={messages('subgroup').length > 0}
					/>
					{#each messages('subgroup') as message}<p class="text-sm text-error">{t(message)}</p>{/each}
				</div>

				<div class="flex flex-col gap-1">
					<label for={`${idPrefix}-label`} class="text-sm font-medium">{t('field.label')}</label>
					<input
						id={`${idPrefix}-label`}
						name="label"
						type="text"
						class="input w-full"
						bind:value={label}
						maxlength="100"
						placeholder={t('contactForm.labelPlaceholder')}
						aria-invalid={messages('label').length > 0}
					/>
					{#each messages('label') as message}<p class="text-sm text-error">{t(message)}</p>{/each}
				</div>

				<div class="flex flex-col gap-1">
					<label for={`${idPrefix}-phone`} class="text-sm font-medium">{t('field.phoneNumber')}</label>
					<input
						id={`${idPrefix}-phone`}
						name="phoneNumber"
						type="tel"
						class="input w-full"
						bind:value={phoneNumber}
						maxlength="30"
						placeholder={t('contactForm.phonePlaceholder')}
						aria-invalid={messages('phoneNumber').length > 0}
					/>
					{#each messages('phoneNumber') as message}<p class="text-sm text-error">{t(message)}</p>{/each}
				</div>

				<div class="flex flex-col gap-1">
					<label for={`${idPrefix}-description`} class="text-sm font-medium">{t('field.description')}</label>
					<textarea
						id={`${idPrefix}-description`}
						name="description"
						class="textarea w-full"
						bind:value={description}
						maxlength="1000"
						placeholder={t('contactForm.descriptionPlaceholder')}
						aria-invalid={messages('description').length > 0}
					></textarea>
					{#each messages('description') as message}<p class="text-sm text-error">{t(message)}</p>{/each}
				</div>

				<div class="flex flex-col gap-2">
					<span class="text-sm font-medium">{t('field.fields')}</span>

					{#each fields as field, i}
						<div class="flex items-center gap-2">
							<input
								type="text"
								name="fieldName"
								class="input w-2/5"
								bind:value={field.name}
								maxlength="100"
								placeholder={t('contactForm.fieldNamePlaceholder')}
								aria-label={t('contactForm.fieldNamePlaceholder')}
							/>
							<input
								type="text"
								name="fieldValue"
								class="input min-w-0 flex-1"
								bind:value={field.value}
								maxlength="500"
								placeholder={t('contactForm.fieldValuePlaceholder')}
								aria-label={t('contactForm.fieldValuePlaceholder')}
							/>
							<button
								type="button"
								class="btn btn-ghost btn-square btn-sm text-error"
								aria-label={t('contactForm.removeField')}
								title={t('contactForm.removeField')}
								onclick={() => removeField(i)}
							>
								<svg class="h-4 w-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
									stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
									<path d="M6 6l12 12M18 6L6 18"></path>
								</svg>
							</button>
						</div>
					{/each}

					<button
						type="button"
						class="flex w-full items-center justify-center gap-2 rounded-lg border-2 border-dashed border-base-content/30 py-2 text-sm font-medium text-base-content/70 transition hover:border-primary/60 hover:bg-primary/5 hover:text-primary"
						onclick={addField}
					>
						<svg class="h-4 w-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
							stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
							<path d="M12 5v14M5 12h14"></path>
						</svg>
						{t('contactForm.addField')}
					</button>

					{#each messages('fields') as message}<p class="text-sm text-error">{t(message)}</p>{/each}
				</div>
			</div>

			<div class="modal-action">
				<button type="button" class="btn" onclick={() => dialog.close()}>{t('common.cancel')}</button>
				<button type="submit" class="btn btn-primary" disabled={saving}>{contact ? t('common.save') : t('common.add')}</button>
			</div>
		</form>
		<!-- Clicking beside the dialog closes it (mouse/touch only; keyboard users have Esc and the visible button). -->
		<form method="dialog" class="modal-backdrop"><button tabindex="-1" aria-hidden="true">{t('common.close')}</button></form>
	{/if}
</dialog>
