<script lang="ts">
	/** Pilihan halaman: ‹ 1 2 3 … 12 › — tidak tampil bila hanya 1 halaman */
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';

	let { page, count, onpage }: { /** halaman aktif, mulai 0 */ page: number; count: number; onpage: (p: number) => void } = $props();

	/** nomor halaman yang ditampilkan; -1 = celah "…" */
	const list = $derived.by(() => {
		const n = count;
		if (n <= 7) return Array.from({ length: n }, (_, i) => i);
		const set = new Set([0, n - 1, page - 1, page, page + 1]);
		if (page <= 3) [1, 2, 3, 4].forEach((p) => set.add(p));
		if (page >= n - 4) [n - 5, n - 4, n - 3, n - 2].forEach((p) => set.add(p));
		const sorted = [...set].filter((p) => p >= 0 && p < n).sort((a, b) => a - b);
		const out: number[] = [];
		sorted.forEach((p, i) => {
			if (i && p - sorted[i - 1] > 1) out.push(-1);
			out.push(p);
		});
		return out;
	});
	const go = (p: number) => onpage(Math.max(0, Math.min(count - 1, p)));
</script>

{#if count > 1}
	<nav class="no-print flex items-center gap-0.5" aria-label="Halaman">
		<button type="button" class="btn btn-ghost btn-icon btn-sm" disabled={page === 0} aria-label="Halaman sebelumnya" onclick={() => go(page - 1)}>
			<ChevronLeft class="size-4" />
		</button>
		{#each list as p, i (i)}
			{#if p < 0}
				<span class="px-1 text-xs text-stone-400">…</span>
			{:else}
				<button
					type="button"
					class="h-7 min-w-7 rounded-md px-1.5 text-xs tabular-nums transition-colors {p === page
						? 'bg-brand-500 font-semibold text-white'
						: 'text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-300 dark:hover:bg-stone-800 dark:hover:text-stone-100'}"
					aria-current={p === page ? 'page' : undefined}
					aria-label="Halaman {p + 1}"
					onclick={() => go(p)}>{p + 1}</button
				>
			{/if}
		{/each}
		<button type="button" class="btn btn-ghost btn-icon btn-sm" disabled={page >= count - 1} aria-label="Halaman berikutnya" onclick={() => go(page + 1)}>
			<ChevronRight class="size-4" />
		</button>
	</nav>
{/if}
