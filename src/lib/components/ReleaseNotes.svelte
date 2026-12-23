<script lang="ts">
	// Renders GitHub release notes as readable headings/bullets with **bold** support, without HTML injection.
	let { notes }: { notes: string } = $props();

	type Segment = { text: string; bold: boolean };
	type Block = { kind: 'heading' | 'bullet' | 'text' | 'space'; segments: Segment[] };

	function parseInline(text: string): Segment[] {
		const segments: Segment[] = [];
		const pattern = /\*\*(.+?)\*\*/g;
		let last = 0;
		for (const match of text.matchAll(pattern)) {
			const index = match.index ?? 0;
			if (index > last) segments.push({ text: text.slice(last, index), bold: false });
			segments.push({ text: match[1], bold: true });
			last = index + match[0].length;
		}
		if (last < text.length) segments.push({ text: text.slice(last), bold: false });
		return segments.length > 0 ? segments : [{ text: '', bold: false }];
	}

	const blocks = $derived.by(() => {
		const parsed: Block[] = notes
			.replace(/\r\n?/g, '\n')
			.split('\n')
			.map((line) => {
				const trimmed = line.trim();
				if (!trimmed) return { kind: 'space', segments: [] } satisfies Block;
				let kind: Block['kind'] = 'text';
				let text = trimmed;
				if (/^#{1,6}\s+/.test(text)) {
					kind = 'heading';
					text = text.replace(/^#{1,6}\s+/, '');
				} else if (/^[*+-]\s+/.test(text)) {
					kind = 'bullet';
					text = text.replace(/^[*+-]\s+/, '');
				}
				text = text.replace(/`([^`]+)`/g, '$1');
				return { kind, segments: parseInline(text) } satisfies Block;
			});
		// Collapse repeated blank lines and trim them at the edges.
		return parsed.filter(
			(block, index) =>
				!(block.kind === 'space' && (index === 0 || parsed[index - 1].kind === 'space' || index === parsed.length - 1))
		);
	});
</script>

{#snippet inline(segments: Segment[])}
	{#each segments as segment}
		{#if segment.bold}<strong>{segment.text}</strong>{:else}{segment.text}{/if}
	{/each}
{/snippet}

<div class="flex flex-col gap-1.5">
	{#each blocks as block}
		{#if block.kind === 'heading'}
			<h4 class="text-sm font-semibold text-base-content">{@render inline(block.segments)}</h4>
		{:else if block.kind === 'bullet'}
			<div class="flex gap-2 text-sm">
				<span aria-hidden="true">•</span>
				<span class="min-w-0 break-words">{@render inline(block.segments)}</span>
			</div>
		{:else if block.kind === 'text'}
			<p class="text-sm break-words">{@render inline(block.segments)}</p>
		{:else}
			<div class="h-1" aria-hidden="true"></div>
		{/if}
	{/each}
</div>
