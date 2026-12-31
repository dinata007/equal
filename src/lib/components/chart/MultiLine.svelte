<script lang="ts" module>
	export interface LineSeries {
		key: string;
		label: string;
		color: string;
		values: number[];
		/** tetap garis di tampilan batang (mis. stok = posisi, bukan arus) */
		line?: boolean;
		/** garis putus-putus (mis. periode pembanding); `values` boleh lebih pendek dari jumlah titik */
		dash?: boolean;
	}
	/** baris keterangan tambahan di tooltip (tanpa garis di grafik), mis. selisih dua seri */
	export interface TipRow {
		label: string;
		values: (number | undefined)[];
		color: (v: number) => string;
	}
	export type ChartKind = 'line' | 'bar';
</script>

<script lang="ts">
	/**
	 * Beberapa garis pada satu sumbu Y (mis. penjualan harian per toko). Crosshair mengunci ke titik X terdekat,
	 * tooltip memuat semua seri di X itu (urutan tetap sesuai `series`) + totalnya; panah kiri/kanan untuk keyboard.
	 * `kind`: garis atau batang berkelompok per titik X.
	 * Legenda di luar komponen (pemanggil yang mengatur seri mana yang tampil).
	 */
	import { compact } from '#lib/util/format.ts';
	import { axisOf } from './axis.ts';

	let {
		series,
		labels,
		titles,
		fmt,
		height = 280,
		ariaLabel,
		allLabels = false,
		showTotal = true,
		kind = 'line',
		tipRows = []
	}: {
		series: LineSeries[];
		/** label sumbu X per titik */
		labels: string[];
		/** label panjang di tooltip per titik */
		titles: string[];
		fmt: (v: number) => string;
		height?: number;
		ariaLabel: string;
		/** tampilkan semua label sumbu X; bila rapat, grafik melebar & bisa digeser */
		allLabels?: boolean;
		/** baris Total di tooltip (matikan bila seri tidak bisa dijumlah) */
		showTotal?: boolean;
		kind?: ChartKind;
		/** ditampilkan di bawah semua seri */
		tipRows?: TipRow[];
	} = $props();

	/** lebar area terlihat; dengan allLabels grafik bisa lebih lebar (digeser) */
	let vw = $state(640);
	let hover = $state<number | null>(null);
	const n = $derived(labels.length);
	const pad = { l: 46, r: 14, t: 14, b: 28 };
	/** jarak minimal antar titik agar semua label muat */
	const MIN_STEP = 22;
	const w = $derived(allLabels ? Math.max(vw, pad.l + pad.r + Math.max(1, n - 1) * MIN_STEP) : vw);
	const iw = $derived(Math.max(10, w - pad.l - pad.r));
	const ih = $derived(height - pad.t - pad.b);
	const axis = $derived(axisOf(Math.max(...series.flatMap((s) => s.values))));
	const top = $derived(axis.top);
	const ticks = $derived(axis.ticks);
	const isBar = $derived(kind === 'bar');
	/** batang: titik X di tengah slot; garis: dari tepi ke tepi */
	const x = (i: number) => pad.l + (isBar ? ((i + 0.5) / Math.max(1, n)) * iw : n < 2 ? iw / 2 : (i / (n - 1)) * iw);
	const y = (v: number) => pad.t + ih - (Math.max(0, v) / top) * ih;
	const labelEvery = $derived(Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 44)))));

	/** kurva monotone: halus tapi tidak melampaui titik data */
	function smooth(vals: number[]) {
		const p = vals.map((v, i) => [x(i), y(v)] as const);
		if (p.length < 2) return p.length ? `M${p[0][0]},${p[0][1]}` : '';
		const k = p.length;
		const d = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0] || 1));
		const m = p.map((_, i) => (i === 0 ? d[0] : i === k - 1 ? d[k - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
		let s = `M${p[0][0].toFixed(1)},${p[0][1].toFixed(1)}`;
		for (let i = 0; i < k - 1; i++) {
			const h = (p[i + 1][0] - p[i][0]) / 3;
			s += `C${(p[i][0] + h).toFixed(1)},${(p[i][1] + m[i] * h).toFixed(1)} ${(p[i + 1][0] - h).toFixed(1)},${(p[i + 1][1] - m[i + 1] * h).toFixed(1)} ${p[i + 1][0].toFixed(1)},${p[i + 1][1].toFixed(1)}`;
		}
		return s;
	}
	const bars = $derived(isBar ? series.filter((s) => !s.line) : []);
	const paths = $derived(series.filter((s) => !isBar || s.line).map((s) => ({ s, d: smooth(s.values) })));
	const slot = $derived(iw / Math.max(1, n));
	/** lebar satu batang (termasuk celah 1px) */
	const bw = $derived(Math.min(14, (slot * 0.8) / Math.max(1, bars.length)));

	function pick(e: PointerEvent) {
		const r = (e.currentTarget as SVGElement).getBoundingClientRect();
		const rel = (e.clientX - r.left - pad.l) / iw;
		hover = Math.min(n - 1, Math.max(0, isBar ? Math.floor(rel * n) : Math.round(rel * (n - 1))));
	}
	function onkey(e: KeyboardEvent) {
		if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
		e.preventDefault();
		const i = hover ?? n - 1;
		hover = Math.min(n - 1, Math.max(0, i + (e.key === 'ArrowRight' ? 1 : -1)));
	}
	const readout = $derived(hover === null ? [] : series.map((s) => ({ s, v: s.values[hover!] as number | undefined })));
	const tipLeft = $derived(hover === null ? 0 : x(hover) > w / 2 ? x(hover) - 12 : x(hover) + 12);
</script>

<div class="w-full min-w-0 {allLabels ? 'overflow-x-auto' : ''}" bind:clientWidth={vw}>
<div class="relative" style="width:{w}px">
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<svg
		class="block outline-none {w > vw ? 'touch-pan-x touch-pan-y' : 'touch-pan-y'}"
		width={w}
		{height}
		role="img"
		aria-label="{ariaLabel}. Gunakan panah kiri/kanan untuk membaca nilai."
		tabindex="0"
		onpointermove={pick}
		onpointerdown={pick}
		onpointerleave={() => (hover = null)}
		onkeydown={onkey}
		onblur={() => (hover = null)}
	>
		{#each ticks as t (t)}
			<line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="var(--viz-grid)" />
			<text x={pad.l - 10} y={y(t)} dy="0.32em" text-anchor="end" class="fill-stone-400 text-[10px] tabular-nums">{compact(t)}</text>
		{/each}
		{#each labels as l, i (i)}
			{#if allLabels || (i % labelEvery === 0 && n - 1 - i >= labelEvery / 2) || i === n - 1}
				<text x={x(i)} y={height - 8} text-anchor={isBar ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} class="fill-stone-400 text-[10px]">{l}</text>
			{/if}
		{/each}

		{#if hover !== null}
			{#if isBar}
				<rect x={x(hover) - slot / 2} y={pad.t} width={slot} height={ih} class="fill-stone-100 dark:fill-stone-800" />
			{:else}
				<line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} class="stroke-stone-300 dark:stroke-stone-600" />
			{/if}
		{/if}
		{#each bars as s, j (s.key)}
			{#each s.values as v, i (i)}
				{#if v > 0}
					<rect x={x(i) + (j - bars.length / 2) * bw} y={y(v)} width={Math.max(1, bw - 1)} height={pad.t + ih - y(v)} rx="1" fill={s.color} />
				{/if}
			{/each}
		{/each}
		{#each paths as { s, d } (s.key)}
			<path {d} fill="none" stroke={s.color} stroke-width={s.dash ? 1.5 : 2} stroke-dasharray={s.dash ? '4 4' : undefined} stroke-linejoin="round" stroke-linecap="round" />
		{/each}
		{#if hover !== null}
			{#each paths as { s } (s.key)}
				{#if s.values[hover] !== undefined}<circle cx={x(hover)} cy={y(s.values[hover])} r="4" fill={s.color} stroke="var(--viz-surface)" stroke-width="2" />{/if}
			{/each}
		{/if}
	</svg>

	{#if hover !== null && readout.length}
		<div
			class="pointer-events-none absolute top-1 z-10 w-56 rounded-xl border border-stone-200 bg-white/95 px-3 py-2.5 text-xs text-stone-900 shadow-lg backdrop-blur dark:border-stone-700 dark:bg-stone-900/95 dark:text-stone-100 {x(hover) > w / 2 ? '-translate-x-full' : ''}"
			style="left:{tipLeft}px"
		>
			<p class="mb-1.5 text-stone-500">{titles[hover]}</p>
			<ul class="space-y-1">
				{#each readout.slice(0, 8) as { s, v } (s.key)}
					<li class="flex items-center gap-2">
						<span class="w-3 shrink-0 border-t-2 {s.dash ? 'border-dashed' : ''}" style="border-color:{s.color}"></span>
						<span class="min-w-0 flex-1 truncate text-stone-500">{s.label}</span>
						<span class="font-semibold tabular-nums">{v === undefined ? '—' : fmt(v)}</span>
					</li>
				{/each}
				{#each tipRows as r (r.label)}
					{@const v = r.values[hover]}
					<li class="flex items-center gap-2">
						<span class="w-3 shrink-0"></span>
						<span class="min-w-0 flex-1 truncate text-stone-500">{r.label}</span>
						<span class="font-semibold tabular-nums" style={v === undefined ? '' : `color:${r.color(v)}`}>{v === undefined ? '—' : fmt(v)}</span>
					</li>
				{/each}
			</ul>
			{#if showTotal && series.length > 1}
				<p class="mt-1.5 flex justify-between border-t border-stone-100 pt-1.5 dark:border-stone-800">
					<span class="text-stone-500">Total</span>
					<span class="font-semibold tabular-nums">{fmt(readout.reduce((a, r) => a + (r.v ?? 0), 0))}</span>
				</p>
			{/if}
		</div>
	{/if}
</div>
</div>
