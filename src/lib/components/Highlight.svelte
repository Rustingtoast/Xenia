<script lang="ts">
	// Text with search matches highlighted. phoneNumber: also matches ignoring separators ("5550101" in
	// "+1 555-0101"). When `field` is given, text is only highlighted if the search filter includes it.
	import { ALL_SEARCH_FIELDS, highlightParts, phoneHighlightParts, type SearchField } from '#lib/contacts.js';

	let {
		text,
		search = '',
		phoneNumber = false,
		field,
		fields = ALL_SEARCH_FIELDS
	}: {
		text: string;
		search?: string;
		phoneNumber?: boolean;
		field?: SearchField;
		fields?: readonly SearchField[];
	} = $props();

	const activeSearch = $derived(field && !fields.includes(field) ? '' : search);
	const parts = $derived(phoneNumber ? phoneHighlightParts(text, activeSearch) : highlightParts(text, activeSearch));
</script>

{#if activeSearch}{#each parts as part, i (i)}{#if part.match}<mark class="search-match">{part.text}</mark>{:else}{part.text}{/if}{/each}{:else}{text}{/if}
