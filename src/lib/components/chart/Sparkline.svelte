<script lang="ts">
	/**
	 * Garis tren mini untuk kartu KPI. Tanpa `labels`/`fmt`: dekoratif saja.
	 * Dengan `labels` + `fmt`: arahkan kursor / sentuh untuk melihat tanggal & nilai, tanggal awal–akhir di bawah,
	 * titik di nilai tertinggi; `prev` = garis putus-putus periode pembanding (urutan sama dengan `values`).
	 * Elemen di dalamnya hanya <span>/<svg> agar sah di dalam <button> kartu.
	 */
	let {
		values,
		height = 40,
		color = 'var(--viz-1)',
		labels,
		fmt,
		prev,
		prevLabel = 'Pembanding'
	}: {
		values: number[];
		height?: number;
		color?: string;
		labels?: string[];
		fmt?: (v: number) => string;
		prev?: (number | null)[];
		prevLabel?: string;
	} = $props();

	let w = $state(120);
	const pad = 5;
	const interactive = $derived(!!labels && !!fmt);
	const prevVals = $derived((prev ?? []).slice(0, values.length).filter((v): v is number => v != null));
	const max = $derived(Math.max(...values, ...prevVals, 0));
	const min = $derived(Math.min(...values, ...prevVals, 0));
	const xAt = (i: number) => pad + (i / Math.max(1, values.length - 1)) * (w - pad * 2);
	const yAt = (v: number) => pad + (1 - (v - min) / (max - min || 1)) * (height - pad * 2);
	const pts = $derived(values.map((v, i) => [xAt(i), yAt(v)] as const));
	const path = (ps: (readonly [number, number])[]) => ps.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
	const line = $derived(path(pts));
	const prevLine = $derived(
		prev && prev.length > 1
			? path(
					prev
						.slice(0, values.length)
						.map((v, i) => (v == null ? null : ([xAt(i), yAt(v)] as const)))
						.filter((p): p is readonly [number, number] => p != null)
				)
			: ''
	);
	const last = $derived(pts.at(-1));
	const peak = $derived(values.length ? values.indexOf(Math.max(...values)) : -1);

	/* sorot titik terdekat dari kursor / sentuhan */
	let hover = $state(-1);
	function onmove(e: PointerEvent) {
		if (!interactive || values.length < 2) return;
		const r = (e.currentTarget as SVGElement).getBoundingClientRect();
		const i = Math.round(((e.clientX - r.left - pad) / Math.max(1, r.width - pad * 2)) * (values.length - 1));
		hover = Math.max(0, Math.min(values.length - 1, i));
	}
	const tipLeft = $derived(hover < 0 ? 0 : Math.min(Math.max(xAt(hover), 60), w - 60));
</script>

<span class="relative block w-full" bind:clientWidth={w} aria-hidden="true">
	{#if values.length > 1}
		<!-- svelte-ignore a11y_no_static_element_interactions (grafik aria-hidden; nilainya tertulis di kartu, sorotan hanya bantuan visual) -->
		<svg
			width={w}
			{height}
			class="block overflow-visible {interactive ? 'touch-pan-y' : ''}"
			onpointermove={onmove}
			onpointerdown={onmove}
			onpointerleave={() => (hover = -1)}
		>
			<path d="{line}L{pts.at(-1)![0]},{height}L{pts[0][0]},{height}Z" fill={color} opacity="0.1" />
			{#if prevLine}<path d={prevLine} fill="none" stroke="var(--viz-muted)" stroke-width="1.5" stroke-dasharray="3 3" stroke-linejoin="round" />{/if}
			<path d={line} fill="none" stroke={color} stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
			{#if interactive && peak >= 0 && peak !== values.length - 1 && values[peak] > 0}
				<circle cx={pts[peak][0]} cy={pts[peak][1]} r="2.5" fill={color} />
			{/if}
			{#if hover >= 0}
				<line x1={pts[hover][0]} x2={pts[hover][0]} y1="0" y2={height} stroke="var(--viz-muted)" stroke-width="1" />
				<circle cx={pts[hover][0]} cy={pts[hover][1]} r="4" fill={color} stroke="var(--viz-surface)" stroke-width="2" />
			{:else if last}
				<circle cx={last[0]} cy={last[1]} r="4" fill={color} stroke="var(--viz-surface)" stroke-width="2" />
			{/if}
		</svg>

		{#if hover >= 0 && labels && fmt}
			<span
				class="pointer-events-none absolute bottom-full z-10 mb-1 -translate-x-1/2 rounded-lg bg-stone-900 px-2 py-1 text-[11px] leading-tight whitespace-nowrap text-white shadow-lg dark:bg-stone-100 dark:text-stone-900"
				style="left: {tipLeft}px"
			>
				<span class="block text-white/70 dark:text-stone-500">{labels[hover]}</span>
				<span class="block font-semibold tabular-nums">{fmt(values[hover])}</span>
				{#if prev?.[hover] != null}<span class="block text-white/70 tabular-nums dark:text-stone-500">{prevLabel} {fmt(prev[hover]!)}</span>{/if}
			</span>
		{/if}

		{#if labels && fmt}
			<span class="mt-0.5 flex justify-between px-1 text-[10px] text-stone-400 tabular-nums">
				<span>{labels[0]}</span>
				{#if peak >= 0 && values[peak] > 0}<span class="truncate px-1">Tertinggi {labels[peak]} · {fmt(values[peak])}</span>{/if}
				<span>{labels.at(-1)}</span>
			</span>
		{/if}
	{/if}
</span>
