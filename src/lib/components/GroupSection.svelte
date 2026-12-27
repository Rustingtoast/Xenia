<script lang="ts">
	// One group: sticky heading plus its contacts, grouped into subgroups and lazy-loaded in chunks as the
	// placeholder below scrolls into view. The placeholder reserves the height still to come, so the page
	// doesn't jump. Rows are draggable within their subgroup to set a manual priority order.
	import {
		ALL_SEARCH_FIELDS,
		SectionLoadState,
		formatSearchFields,
		groupKey,
		sectionId,
		type Contact,
		type ContactChange,
		type SearchField,
		type SectionChunkResponse
	} from '#lib/contacts.js';
	import { t } from '#lib/i18n/t.js';
	import ContactRow from './ContactRow.svelte';
	import Highlight from './Highlight.svelte';

	// `search`: only matching contacts are loaded, and matches are highlighted. The page gives every search its
	// own sections (keyed on it), so a section never mixes results of two searches.
	let {
		name,
		count,
		first = false,
		search = '',
		searchFields = ALL_SEARCH_FIELDS,
		groupNames = [],
		onchanged
	}: {
		name: string;
		count: number;
		first?: boolean;
		search?: string;
		searchFields?: readonly SearchField[];
		groupNames?: string[];
		onchanged: (change: ContactChange) => void;
	} = $props();

	let contacts = $state<Contact[]>([]);
	let loadState = $state<SectionLoadState>(SectionLoadState.NotStarted);
	/** List position to continue after (from the last chunk). */
	let next = $state<string | null>(null);
	let remaining = $state(0);
	let failed = $state(false);
	/** Bumped by reload(), so answers to requests from before a reload are ignored. */
	let generation = $state(0);
	let loading = false;
	/** The contact being dragged, or null. */
	let draggedId = $state<number | null>(null);
	/** Where the dragged contact will land while dragging: the hovered row and whether it inserts after it. */
	let dropTarget = $state<{ id: number; after: boolean } | null>(null);
	/** The mounted rows by contact id, so a contact can be scrolled to and its details opened. */
	const rows: Record<number, ContactRow> = $state({});

	const placeholderRows = $derived(loadState === SectionLoadState.NotStarted ? count : remaining);

	// The loaded contacts grouped by their subgroup, in list order. Grouped by a case-insensitive key so
	// "Kids" and "kids" are one subgroup, like the NOCASE column orders them.
	const subgroups = $derived.by(() => {
		const list: { key: string; subgroup: string; contacts: Contact[] }[] = [];
		for (const contact of contacts) {
			const key = groupKey(contact.subgroup);
			const last = list[list.length - 1];
			if (last && last.key === key) last.contacts.push(contact);
			else list.push({ key, subgroup: contact.subgroup, contacts: [contact] });
		}
		return list;
	});

	async function loadMore() {
		if (loading || loadState === SectionLoadState.Complete) return;
		loading = true;
		failed = false;
		const started = generation;
		const query = new URLSearchParams({ name });
		if (next) query.set('after', next);
		if (search) query.set('q', search);
		const fields = formatSearchFields(searchFields);
		if (search && fields) query.set('f', fields);
		try {
			const response = await fetch(`/contacts/group?${query}`);
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const chunk: SectionChunkResponse = await response.json();
			if (started !== generation) return;
			contacts.push(...chunk.contacts);
			remaining = chunk.remaining;
			next = chunk.next;
			loadState = chunk.next ? SectionLoadState.Partial : SectionLoadState.Complete;
		} catch {
			if (started === generation) failed = true;
		} finally {
			loading = false;
		}
	}

	/** Forget the loaded rows and load again from the start (e.g. after Undo put a contact back). */
	export function reload() {
		generation++;
		contacts = [];
		next = null;
		loadState = SectionLoadState.NotStarted;
		failed = false;
		loading = false;
	}

	/** Remove a deleted contact from the loaded rows. */
	export function remove(id: number) {
		contacts = contacts.filter((contact) => contact.id !== id);
	}

	/**
	 * Loads chunks until the contact's row is fetched (or the section is fully loaded or failed),
	 * then scrolls it into view and opens its details. Used by the "View" button after creating.
	 */
	export async function reveal(id: number) {
		while (!contacts.some((contact) => contact.id === id) && loadState !== SectionLoadState.Complete && !failed) {
			if (loading) {
				// A scroll-triggered load is already running; wait for it to finish before the next chunk.
				await new Promise((resolve) => setTimeout(resolve, 20));
			} else {
				await loadMore();
			}
		}
		rows[id]?.reveal();
	}

	// Drag-and-drop reorder, within one subgroup.
	function beginDrag(event: DragEvent, id: number) {
		draggedId = id;
		if (event.dataTransfer) {
			event.dataTransfer.effectAllowed = 'move';
			event.dataTransfer.setData('text/plain', String(id));
		}
	}

	function allowDrop(event: DragEvent, targetId: number) {
		event.preventDefault();
		const id = draggedId;
		if (id === null || id === targetId) {
			dropTarget = null;
			return;
		}
		const dragged = contacts.find((contact) => contact.id === id);
		const target = contacts.find((contact) => contact.id === targetId);
		if (!dragged || !target || groupKey(dragged.subgroup) !== groupKey(target.subgroup)) {
			dropTarget = null;
			return;
		}
		// Show where the drop will land: upper half of the row inserts before it, lower half after it (the
		// same rule dropOn applies). Only within the dragged contact's subgroup, so the preview never
		// suggests a move that would be a no-op.
		const element = event.currentTarget as HTMLElement;
		const rect = element.getBoundingClientRect();
		dropTarget = { id: targetId, after: event.clientY > rect.top + rect.height / 2 };
	}

	/** The pointer left the list (over a heading or the placeholder), so the drop preview is no longer valid. */
	function leaveList(event: DragEvent) {
		const next = event.relatedTarget as Node | null;
		if (next && (event.currentTarget as Node).contains(next)) return;
		dropTarget = null;
	}

	/** The drop preview for a row: 'before' or 'after' when it is the current target, otherwise null. */
	function dropPreviewFor(id: number): 'before' | 'after' | null {
		if (!dropTarget || dropTarget.id !== id) return null;
		return dropTarget.after ? 'after' : 'before';
	}

	function dropOn(event: DragEvent, targetId: number) {
		event.preventDefault();
		const id = draggedId;
		draggedId = null;
		dropTarget = null;
		if (id === null || id === targetId) return;
		const from = contacts.findIndex((contact) => contact.id === id);
		const target = contacts.find((contact) => contact.id === targetId);
		if (from === -1 || !target) return;
		const dragged = contacts[from];
		if (groupKey(dragged.subgroup) !== groupKey(target.subgroup)) return; // only reorder within the same subgroup

		// Drop in the lower half of the target row: insert after it (so the last spot is reachable);
		// upper half: before it.
		const element = event.currentTarget as HTMLElement;
		const rect = element.getBoundingClientRect();
		const after = event.clientY > rect.top + rect.height / 2;

		const reordered = [...contacts];
		reordered.splice(from, 1);
		const to = reordered.findIndex((contact) => contact.id === targetId) + (after ? 1 : 0);
		reordered.splice(to, 0, dragged);
		contacts = reordered;
		void persistOrder(
			dragged.subgroup,
			reordered.filter((contact) => groupKey(contact.subgroup) === groupKey(dragged.subgroup)).map((contact) => contact.id)
		);
	}

	function endDrag() {
		draggedId = null;
		dropTarget = null;
	}

	async function persistOrder(subgroup: string, ids: number[]) {
		try {
			const response = await fetch('/contacts/reorder', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ group: name, subgroup, ids })
			});
			if (!response.ok) reload();
		} catch {
			reload();
		}
	}

	// Calls loadMore when the element comes within 300px of the screen.
	function loadWhenVisible(node: HTMLElement) {
		const observer = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) loadMore();
		}, { rootMargin: '300px 0px' });
		observer.observe(node);
		return () => observer.disconnect();
	}
</script>

<section id={sectionId(name)} aria-labelledby="{sectionId(name)}-heading" class="scroll-mt-(--list-sticky-top)">
	<h2
		id="{sectionId(name)}-heading"
		class={[
			// Sticks just below the sticky top bar + search bar (--list-sticky-top in app.css).
			'sticky top-(--list-sticky-top) z-10 bg-base-200/95 px-4 py-1 text-sm font-bold text-primary backdrop-blur',
			first && 'rounded-t-box md:rounded-none'
		]}
	>
		<Highlight text={name} {search} field="group" fields={searchFields} />
	</h2>
	{#each subgroups as subgroup (subgroup.key)}
		{#if subgroup.subgroup}
			<h3 class="px-4 py-1 text-xs font-semibold tracking-wide text-base-content/50 uppercase">
				<Highlight text={subgroup.subgroup} {search} field="subgroup" fields={searchFields} />
			</h3>
		{/if}
		<ul ondragleave={leaveList}>
			{#each subgroup.contacts as contact (contact.id)}
				<ContactRow
					bind:this={rows[contact.id]}
					{contact}
					{search}
					{searchFields}
					{groupNames}
					{onchanged}
					ondeleted={remove}
					dragged={draggedId === contact.id}
					dropPreview={dropPreviewFor(contact.id)}
					ondragstart={(event) => beginDrag(event, contact.id)}
					ondragover={(event) => allowDrop(event, contact.id)}
					ondrop={(event) => dropOn(event, contact.id)}
					ondragend={endDrag}
				/>
			{/each}
		</ul>
	{/each}
	{#if loadState !== SectionLoadState.Complete}
		<!-- Re-created after every chunk, so a placeholder that is still on screen triggers the next load. -->
		{#key `${generation}:${next}`}
			<div
				{@attach loadWhenVisible}
				aria-busy={!failed}
				style="--rows: {placeholderRows}"
				class="flex h-[calc(var(--rows)*var(--contact-row-height))] items-start justify-center pt-4"
			>
				{#if failed}
					<button type="button" class="btn btn-sm" onclick={loadMore}>{t('section.loadFailed')}</button>
				{:else}
					<span class="loading loading-dots loading-sm text-base-content/40"></span>
					<span class="sr-only">{t('section.loading')}</span>
				{/if}
			</div>
		{/key}
	{/if}
</section>
