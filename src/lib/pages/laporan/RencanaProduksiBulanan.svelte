<script lang="ts">
	/**
	 * Kartu di halaman Mutasi Stok Toko (di bawah Penerimaan vs Jual): Analisa Persiapan Produksi per bulan setahun, per kategori,
	 * dari penjualan tahun sebelumnya yang disejajarkan menurut hari Lebaran (lihat rencana-produksi.ts).
	 * Tahun rencana: tahun periode atau tahun berikutnya. Grafik kebutuhan vs realisasi + tabel rencana kategori × bulan.
	 */
	import { api } from '#lib/util/api.ts';
	import { compact, date as fdate, num } from '#lib/util/format.ts';
	import type { TokoJualTigaTahun } from '#lib/server/toko-stock-report.ts';
	import { LEBARAN_DAYS } from '#lib/domain/idul-fitri.ts';
	import { CADANGAN, LEBARAN_AFTER, rencanaProduksi } from '#lib/domain/rencana-produksi.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';

	let { year, location }: { year: number; location: string } = $props();

	const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

	let data = $state<TokoJualTigaTahun | null>(null);
	let loading = $state(false);
	let error = $state('');
	let seq = 0;
	$effect(() => {
		const y = year;
		const my = ++seq;
		loading = true;
		error = '';
		api<TokoJualTigaTahun>(`/api/stok/laporan?mode=jual-3-tahun&year=${y}`)
			.then((d) => my === seq && (data = d))
			.catch((e) => my === seq && (error = e instanceof Error ? e.message : 'Analisa persiapan produksi gagal dimuat'))
			.finally(() => my === seq && (loading = false));
	});
	const cur = $derived(data && data.year === year ? data : null);

	/** tahun rencana: tahun periode atau tahun berikutnya */
	let planSel = $state<'this' | 'next'>('next');
	const plan = $derived(planSel === 'next' ? year + 1 : year);
	const r = $derived(cur ? rencanaProduksi(cur, plan) : null);

	let katSel = $state('');
	const kat = $derived(r?.cats.includes(katSel) ? katSel : '');
	const ki = $derived(r && kat ? r.cats.indexOf(kat) : -1);
	const sumCats = (rows: number[][], m: number) => rows.reduce((t, row) => t + row[m], 0);
	const kebutuhan = $derived(r ? MON.map((_, m) => (ki >= 0 ? r.kebutuhan[ki][m] : sumCats(r.kebutuhan, m))) : Array(12).fill(0));
	const realisasi = $derived(r?.realisasi ? MON.map((_, m) => (ki >= 0 ? r.realisasi![ki][m] : sumCats(r.realisasi!, m))) : null);
	const realMonths = $derived(r?.realisasiMonths ?? 0);
	const totalKeb = $derived(kebutuhan.reduce((a, b) => a + b, 0));
	const peak = $derived(kebutuhan.reduce((b, v, i) => (v > kebutuhan[b] ? i : b), 0));

	/* ---------------- grafik ---------------- */
	let w = $state(720);
	const H = 250;
	const pad = { l: 46, r: 10, t: 22, b: 26 };
	const iw = $derived(Math.max(10, w - pad.l - pad.r));
	const ih = H - pad.t - pad.b;
	const top = $derived.by(() => {
		const max = Math.max(1, ...kebutuhan, ...(realisasi ?? []));
		const raw = max / 4;
		const p = Math.pow(10, Math.floor(Math.log10(raw)));
		return ([1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? p * 10) * 4;
	});
	const ticks = $derived([0, 1, 2, 3, 4].map((i) => (top / 4) * i));
	const slot = $derived(iw / 12);
	const pair = $derived(!!realisasi);
	const bw = $derived(Math.max(3, Math.min(24, pair ? (slot - 10) / 2 : slot - 12)));
	const y = (v: number) => pad.t + ih - (v / top) * ih;
	function bar(x: number, v: number) {
		const h = Math.max(0, pad.t + ih - y(v));
		if (h <= 0) return '';
		const rr = Math.min(4, h, bw / 2);
		const b = pad.t + ih;
		return `M${x},${b}V${b - h + rr}Q${x},${b - h} ${x + rr},${b - h}H${x + bw - rr}Q${x + bw},${b - h} ${x + bw},${b - h + rr}V${b}Z`;
	}
	/** posisi x tanggal (YYYY-MM-DD) di sumbu bulan tahun rencana */
	function xOf(iso: string) {
		const d = new Date(iso + 'T00:00:00Z');
		const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
		const months = (d.getUTCFullYear() - plan) * 12 + d.getUTCMonth() + (d.getUTCDate() - 1) / days;
		return pad.l + slot * Math.max(0, Math.min(12, months));
	}
	const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
	const band = $derived(r?.lebaran ? { x0: xOf(addDays(r.lebaran, -LEBARAN_DAYS)), x1: xOf(r.lebaran), xl: xOf(r.lebaran) } : null);
	let hover = $state<number | null>(null);
	const tipLeft = $derived(hover == null ? 0 : Math.min(Math.max(pad.l + slot * hover + slot / 2, 110), w - 110));

	/* ---------------- tabel rencana kategori × bulan ---------------- */
	type TRow = { id: string; kat: string; tren: number; m: number[]; total: number };
	const tableRows = $derived<TRow[]>(r ? r.cats.map((c, i) => ({ id: c, kat: c, tren: r.tren[i], m: r.kebutuhan[i], total: r.kebutuhan[i].reduce((a, b) => a + b, 0) })).filter((x) => x.total > 0) : []);
	const cols: Col<TRow>[] = [
		{ key: 'kat', label: 'Kategori', value: (x) => x.kat, class: 'font-medium' },
		{ key: 'tren', label: 'Tren', align: 'right', value: (x) => x.tren, format: (v) => `${v >= 1 ? '+' : '−'}${Math.round(Math.abs(v - 1) * 100)}%`, filter: false },
		...MON.map((m, i): Col<TRow> => ({ key: `m${i + 1}`, label: m, align: 'right', value: (x) => x.m[i], format: (v) => (v ? num(v) : ''), sum: true, filter: false })),
		{ key: 'total', label: 'Setahun', align: 'right', value: (x) => x.total, format: num, sum: true, filter: false, class: 'font-semibold' }
	];
	const segCls = (on: boolean) => `h-8 rounded-[10px] px-3 text-sm font-medium transition ${on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`;
</script>

<section class="card mt-6 overflow-clip">
	<div class="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div>
			<h2 class="font-semibold">Analisa Persiapan Produksi {plan}{kat ? ` · ${kat}` : ''}</h2>
			<div class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-500">
				<span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-1)"></span>Perkiraan kebutuhan {num(totalKeb)} pcs</span>
				{#if realisasi}<span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-2)"></span>Realisasi jual {plan}</span>{/if}
				{#if r?.lebaran}<span class="inline-flex items-center gap-1.5"><span class="h-3 w-0.5 bg-rose-500"></span>Idul Fitri {fdate(r.lebaran)}</span>{/if}
				<span>dasar penjualan {plan - 1} · {location}{loading && cur ? ' · memperbarui…' : ''}</span>
			</div>
		</div>
		<div class="no-print flex items-center gap-2">
			<span class="text-xs text-stone-500">Rencana:</span>
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Tahun rencana">
				<button type="button" class={segCls(planSel === 'this')} aria-pressed={planSel === 'this'} onclick={() => (planSel = 'this')}>{year}</button>
				<button type="button" class={segCls(planSel === 'next')} aria-pressed={planSel === 'next'} onclick={() => (planSel = 'next')}>{year + 1}</button>
			</div>
		</div>
	</div>

	{#if error}
		<div class="p-4 text-sm text-rose-600">{error}</div>
	{:else if !r}
		<div class="p-8 text-center text-sm text-stone-500">Menghitung persiapan produksi…</div>
	{:else}
		<div class="p-3">
			{#if r.cats.length > 1}
				<div class="scroll-tabs -mx-1 mb-3 flex gap-1 overflow-x-auto px-1" role="tablist" aria-label="Kategori">
					{#each ['', ...r.cats] as k (k)}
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

			<p class="mb-2 text-sm text-stone-600 dark:text-stone-300">
				Bulan tersibuk <b class="font-medium text-stone-900 dark:text-stone-100">{MONTHS[peak]}</b> (±{num(kebutuhan[peak])} pcs){#if r.lebaran}; masa ramai menjelang Idul Fitri {fdate(addDays(r.lebaran, -LEBARAN_DAYS))} – {fdate(addDays(r.lebaran, -1))} — produksi sebaiknya siap sebelum masa itu dimulai{/if}.
			</p>

			<div class="relative w-full min-w-0" bind:clientWidth={w}>
				<svg width={w} height={H} class="block" role="img" aria-label="Perkiraan kebutuhan produksi per bulan {plan}{kat ? `, ${kat}` : ''}" onpointerleave={() => (hover = null)}>
					{#if band}
						<!-- masa menjelang Lebaran -->
						<rect x={band.x0} y={pad.t} width={Math.max(0, band.x1 - band.x0)} height={ih} fill="color-mix(in oklab, var(--color-rose-500) 7%, transparent)" />
						<text x={(band.x0 + band.x1) / 2} y={pad.t - 8} text-anchor="middle" class="fill-rose-600 text-[10px] dark:fill-rose-400">menjelang Lebaran</text>
					{/if}
					{#each ticks as t (t)}
						<line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="var(--viz-grid)" />
						<text x={pad.l - 8} y={y(t)} dy="0.32em" text-anchor="end" class="fill-stone-400 text-[10px] tabular-nums">{compact(t)}</text>
					{/each}
					{#each MON as m, i (m)}
						{@const x0 = pad.l + slot * i + (slot - (pair ? bw * 2 + 2 : bw)) / 2}
						<rect x={pad.l + slot * i} y={pad.t} width={slot} height={ih} fill={hover === i ? 'var(--viz-grid)' : 'transparent'} opacity="0.5" role="presentation" onpointerenter={() => (hover = i)} />
						<path d={bar(x0, kebutuhan[i])} fill="var(--viz-1)" class="pointer-events-none" />
						{#if realisasi && i < realMonths}<path d={bar(x0 + bw + 2, realisasi[i])} fill="var(--viz-2)" class="pointer-events-none" />{/if}
						<text x={pad.l + slot * i + slot / 2} y={H - 8} text-anchor="middle" class="fill-stone-400 text-[10px]">{m}</text>
					{/each}
					{#if band}<line x1={band.xl} x2={band.xl} y1={pad.t} y2={pad.t + ih} class="stroke-rose-500" stroke-width="1.5" stroke-dasharray="3 3" />{/if}
				</svg>
				{#if hover != null}
					<div class="pointer-events-none absolute top-0 z-10 w-56 -translate-x-1/2 rounded-xl border border-stone-200 bg-white/95 px-3 py-2.5 text-xs shadow-lg backdrop-blur dark:border-stone-700 dark:bg-stone-900/95" style="left:{tipLeft}px">
						<p class="mb-1.5 text-stone-500">{MONTHS[hover]} {plan}{kat ? ` · ${kat}` : ''}</p>
						<p class="flex items-center gap-2"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-1)"></span><span class="flex-1 text-stone-500">Perkiraan kebutuhan</span><b class="tabular-nums">{num(kebutuhan[hover])} pcs</b></p>
						{#if realisasi && hover < realMonths}
							<p class="flex items-center gap-2"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-2)"></span><span class="flex-1 text-stone-500">Realisasi jual</span><b class="tabular-nums">{num(realisasi[hover])} pcs</b></p>
						{/if}
					</div>
				{/if}
			</div>
		</div>

		{#key `${plan}`}
			<DataTable
				id="toko-mutasi-stok:rencana-produksi"
				rows={tableRows}
				columns={cols}
				freeze={1}
				selectable={false}
				rowKey={(x) => x.id}
				initialSort={{ key: 'total', dir: -1 }}
				search={false}
				exportName="Rencana Produksi {plan} {location}"
				maxHeight="none"
				rowClass={(x) => (x.kat === kat ? 'is-sel' : '')}
			/>
		{/key}
	{/if}
</section>
<p class="no-print mt-2 text-xs text-stone-400">
	Perkiraan kebutuhan (pcs) = penjualan {plan - 1} pada hari padanannya × tren kategori × cadangan {Math.round((CADANGAN - 1) * 100)}%. Hari padanan: {LEBARAN_DAYS} hari sebelum s.d. {LEBARAN_AFTER} hari sesudah Idul Fitri
	disejajarkan menurut jarak ke hari raya (Idul Fitri {plan} {r?.lebaran ? fdate(r.lebaran) : '—'} ↔ {plan - 1} {r?.lebaranBase ? fdate(r.lebaranBase) : '—'}), selebihnya tanggal kalender yang sama. Tren = penjualan {plan - 1} ÷ {plan - 2}
	pada hari padanan (dibatasi −50% s.d. +100%).{#if r && r.estimated > 0} Sebagian hari {plan - 1} belum berjalan ({Math.round(r.estimated * 100)}% kebutuhan) dan diperkirakan dari {plan - 2}.{/if} Nota JUAL tanpa batal, toko EQUALTREV Parahyangan.
</p>
