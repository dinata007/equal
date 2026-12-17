<script lang="ts">
	/**
	 * Kartu di bawah pivot Mutasi Stok Toko: penerimaan (nota TERIMA) vs penjualan (nota JUAL) per bulan setahun, per kategori (tab).
	 * Grafik batang berpasangan satu sumbu + tabel. Toko EQUALTREV Parahyangan; Rp = qty × harga beli. Data: toko-stock-report.ts tokoTerimaJual.
	 */
	import { api } from '#lib/util/api.ts';
	import { compact, money, num, short } from '#lib/util/format.ts';
	import type { TokoTerimaJual } from '#lib/server/toko-stock-report.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';

	let { year, location }: { year: number; location: string } = $props();

	const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

	let data = $state<TokoTerimaJual | null>(null);
	let loading = $state(false);
	let error = $state('');
	let seq = 0;
	$effect(() => {
		const y = year;
		const my = ++seq;
		loading = true;
		error = '';
		api<TokoTerimaJual>(`/api/stok/laporan?mode=terima-jual&year=${y}`)
			.then((d) => my === seq && (data = d))
			.catch((e) => my === seq && (error = e instanceof Error ? e.message : 'Penerimaan vs jual gagal dimuat'))
			.finally(() => my === seq && (loading = false));
	});
	const cur = $derived(data && data.year === year ? data : null);

	let measure = $state<'qty' | 'rp'>('qty');
	const isRp = $derived(measure === 'rp');
	const fmt = $derived(isRp ? money : num);
	const fmtShort = $derived(isRp ? short : (v: number) => `${num(v)} pcs`);

	/* tab kategori: '' = semua; kategori yang tidak ada di tahun ini dianggap semua */
	let katSel = $state('');
	const kat = $derived(cur?.cats.includes(katSel) ? katSel : '');

	/** per bulan 1–12: [terima, jual] sesuai isi & kategori */
	const series = $derived.by(() => {
		const terima = Array(12).fill(0);
		const jual = Array(12).fill(0);
		if (!cur) return { terima, jual };
		const ki = kat ? cur.cats.indexOf(kat) : -1;
		for (let i = 0; i < cur.rows.length; i += 6) {
			if (ki >= 0 && cur.rows[i] !== ki) continue;
			const m = cur.rows[i + 1] - 1;
			terima[m] += isRp ? cur.rows[i + 3] : cur.rows[i + 2];
			jual[m] += isRp ? cur.rows[i + 5] : cur.rows[i + 4];
		}
		return { terima, jual };
	});
	const months = $derived(cur?.months ?? 12);
	const totTerima = $derived(series.terima.reduce((a, b) => a + b, 0));
	const totJual = $derived(series.jual.reduce((a, b) => a + b, 0));

	/* ---------------- grafik batang berpasangan ---------------- */
	let w = $state(720);
	const H = 240;
	const pad = { l: 46, r: 10, t: 12, b: 26 };
	const iw = $derived(Math.max(10, w - pad.l - pad.r));
	const ih = H - pad.t - pad.b;
	const top = $derived.by(() => {
		const max = Math.max(1, ...series.terima, ...series.jual);
		const raw = max / 4;
		const p = Math.pow(10, Math.floor(Math.log10(raw)));
		return ([1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? p * 10) * 4;
	});
	const ticks = $derived([0, 1, 2, 3, 4].map((i) => (top / 4) * i));
	const slot = $derived(iw / 12);
	const bw = $derived(Math.max(3, Math.min(22, (slot - 10) / 2)));
	const y = (v: number) => pad.t + ih - (v / top) * ih;
	/** batang dengan sudut atas membulat 4px, menempel di sumbu */
	function bar(x: number, v: number) {
		const h = Math.max(0, pad.t + ih - y(v));
		if (h <= 0) return '';
		const r = Math.min(4, h, bw / 2);
		const b = pad.t + ih;
		return `M${x},${b}V${b - h + r}Q${x},${b - h} ${x + r},${b - h}H${x + bw - r}Q${x + bw},${b - h} ${x + bw},${b - h + r}V${b}Z`;
	}
	let hover = $state<number | null>(null);
	const tipLeft = $derived(hover == null ? 0 : Math.min(Math.max(pad.l + slot * hover + slot / 2, 100), w - 100));

	/* ---------------- tabel ---------------- */
	/** persen penjualan dari penerimaan (jual ÷ terima); '—' bila tidak ada penerimaan tapi ada penjualan */
	const persen = (jual: number, terima: number) => (terima > 0 ? `${Math.round((jual / terima) * 100).toLocaleString('id-ID')}%` : jual > 0 ? '—' : '');
	type TRow = { id: string; label: string; m: (number | string)[]; total: number | string };
	const tableRows = $derived<TRow[]>([
		{ id: 'terima', label: 'Penerimaan', m: series.terima, total: totTerima },
		{ id: 'jual', label: 'Jual', m: series.jual, total: totJual },
		{ id: 'persen', label: '% Jual dari penerimaan', m: series.jual.map((v, i) => persen(v, series.terima[i])), total: persen(totJual, totTerima) },
		{ id: 'selisih', label: 'Selisih (terima − jual)', m: series.terima.map((v, i) => v - series.jual[i]), total: totTerima - totJual }
	]);
	/** angka diformat sesuai isi; baris persen sudah berupa teks */
	const cellFmt = (v: number | string) => (typeof v === 'string' ? v : v ? fmt(v) : '');
	const cols = $derived<Col<TRow>[]>([
		{ key: 'label', label: isRp ? 'Rp' : 'Qty', value: (r) => r.label, filter: false, class: 'font-medium' },
		...MON.slice(0, months).map((m, i): Col<TRow> => ({ key: `m${i + 1}`, label: m, align: 'right', value: (r) => r.m[i], format: cellFmt, filter: false })),
		{ key: 'total', label: 'Setahun', align: 'right', value: (r) => r.total, format: cellFmt, filter: false, class: 'font-semibold' }
	]);
	const segCls = (on: boolean) => `h-8 rounded-[10px] px-3 text-sm font-medium transition ${on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`;
</script>

<section class="card mt-6 overflow-clip">
	<div class="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div>
			<h2 class="font-semibold">Penerimaan vs Jual per Bulan · {year}{kat ? ` · ${kat}` : ''}</h2>
			<div class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-500">
				<span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-1)"></span>Penerimaan {fmtShort(totTerima)}</span>
				<span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-2)"></span>Jual {fmtShort(totJual)}</span>
				{#if totTerima > 0}<span>Jual = <b class="font-semibold text-stone-700 dark:text-stone-200">{persen(totJual, totTerima)}</b> dari penerimaan</span>{/if}
				<span>{location}{loading && cur ? ' · memperbarui…' : ''}</span>
			</div>
		</div>
		<div class="no-print flex items-center gap-2">
			<span class="text-xs text-stone-500">Isi:</span>
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Isi penerimaan vs jual">
				<button type="button" class={segCls(!isRp)} aria-pressed={!isRp} onclick={() => (measure = 'qty')}>Qty</button>
				<button type="button" class={segCls(isRp)} aria-pressed={isRp} onclick={() => (measure = 'rp')}>Rp</button>
			</div>
		</div>
	</div>

	{#if error}
		<div class="p-4 text-sm text-rose-600">{error}</div>
	{:else if !cur}
		<div class="p-8 text-center text-sm text-stone-500">Memuat penerimaan vs jual…</div>
	{:else}
		<div class="p-3">
			<!-- tab kategori -->
			{#if cur.cats.length > 1}
				<div class="scroll-tabs -mx-1 mb-3 flex gap-1 overflow-x-auto px-1" role="tablist" aria-label="Kategori">
					{#each ['', ...cur.cats] as k (k)}
						<button
							type="button"
							role="tab"
							aria-selected={kat === k}
							class="shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition {kat === k ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900' : 'bg-stone-100 text-stone-600 hover:text-stone-900 dark:bg-stone-800 dark:text-stone-300 dark:hover:text-stone-100'}"
							onclick={() => (katSel = k)}>{k || 'Semua'}</button
						>
					{/each}
				</div>
			{/if}

			<!-- grafik -->
			<div class="relative w-full min-w-0" bind:clientWidth={w}>
				<svg width={w} height={H} class="block" role="img" aria-label="Penerimaan dan jual per bulan {year}{kat ? `, kategori ${kat}` : ''}" onpointerleave={() => (hover = null)}>
					{#each ticks as t (t)}
						<line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="var(--viz-grid)" />
						<text x={pad.l - 8} y={y(t)} dy="0.32em" text-anchor="end" class="fill-stone-400 text-[10px] tabular-nums">{compact(t)}</text>
					{/each}
					{#each MON as m, i (m)}
						{@const x0 = pad.l + slot * i + (slot - (bw * 2 + 2)) / 2}
						<!-- area sentuh selebar slot bulan -->
						<rect x={pad.l + slot * i} y={pad.t} width={slot} height={ih} fill={hover === i ? 'var(--viz-grid)' : 'transparent'} opacity="0.5" role="presentation" onpointerenter={() => (hover = i)} />
						{#if i < months}
							<path d={bar(x0, series.terima[i])} fill="var(--viz-1)" class="pointer-events-none" />
							<path d={bar(x0 + bw + 2, series.jual[i])} fill="var(--viz-2)" class="pointer-events-none" />
						{/if}
						<text x={pad.l + slot * i + slot / 2} y={H - 8} text-anchor="middle" class="text-[10px] {i < months ? 'fill-stone-400' : 'fill-stone-300 dark:fill-stone-600'}">{m}</text>
					{/each}
				</svg>
				{#if hover != null && hover < months}
					{@const t = series.terima[hover]}
					{@const j = series.jual[hover]}
					<div class="pointer-events-none absolute top-0 z-10 w-52 -translate-x-1/2 rounded-xl border border-stone-200 bg-white/95 px-3 py-2.5 text-xs shadow-lg backdrop-blur dark:border-stone-700 dark:bg-stone-900/95" style="left:{tipLeft}px">
						<p class="mb-1.5 text-stone-500">{MONTHS[hover]} {year}{kat ? ` · ${kat}` : ''}</p>
						<p class="flex items-center gap-2"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-1)"></span><span class="flex-1 text-stone-500">Penerimaan</span><b class="tabular-nums">{fmtShort(t)}</b></p>
						<p class="flex items-center gap-2"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-2)"></span><span class="flex-1 text-stone-500">Jual</span><b class="tabular-nums">{fmtShort(j)}</b></p>
						<p class="mt-1.5 flex justify-between border-t border-stone-100 pt-1.5 dark:border-stone-800">
							<span class="text-stone-500">Jual dari penerimaan</span><span class="font-semibold tabular-nums">{persen(j, t) || '—'}</span>
						</p>
						<p class="flex justify-between">
							<span class="text-stone-500">Selisih</span><span class="font-semibold tabular-nums {t - j < 0 ? 'text-rose-600 dark:text-rose-400' : ''}">{t - j < 0 ? '−' : ''}{fmtShort(Math.abs(t - j))}</span>
						</p>
					</div>
				{/if}
			</div>
		</div>

		<!-- tabel -->
		{#key `${measure}|${kat}|${months}`}
			<DataTable
				id="toko-mutasi-stok:terima-jual"
				rows={tableRows}
				columns={cols}
				search={false}
				selectable={false}
				rowKey={(r) => r.id}
				exportName="Penerimaan vs Jual {isRp ? 'Rp ' : ''}{kat ? kat + ' ' : ''}{location} {year}"
				maxHeight="none"
				rowClass={(r) => (r.id === 'selisih' || r.id === 'persen' ? 'text-stone-500' : '')}
			/>
		{/key}
	{/if}
</section>
<p class="no-print mt-2 text-xs text-stone-400">
	Penerimaan = qty nota TERIMA toko; Jual = qty nota JUAL tanpa nota batal (retur tidak dikurangkan). Isi Rp = qty × harga beli (kolom hjual master produk) untuk keduanya, supaya sebanding. % Jual dari penerimaan = jual ÷ penerimaan × 100% (di atas 100% = terjual lebih banyak dari yang diterima bulan itu, stok lama ikut terjual; "—" = ada penjualan tanpa penerimaan). Selisih positif = barang masuk lebih banyak dari yang terjual. Tahun = tahun dari tanggal akhir periode di atas.
</p>
