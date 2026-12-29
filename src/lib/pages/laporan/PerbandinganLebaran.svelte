<script lang="ts">
	/**
	 * Perbandingan penjualan menjelang Idul Fitri: 4 bulan (120 hari, LEBARAN_DAYS) sebelum tanggal acuan s.d. H-1, Th Skr vs Th Lalu.
	 * Tanggal acuan tiap tahun bebas dipilih (satu tanggal), default tanggal Idul Fitri versi pemerintah (IDUL_FITRI); disimpan di browser.
	 * Disejajarkan per 30 hari dihitung mundur dari tanggal akhir periode (Bulan -1 = H-30 s.d. H-1 dari hari sesudah tanggal akhir, …),
	 * jadi bulan yang sama menjelang hari raya dibandingkan walau tanggal kalendernya bergeser. Isi Qty / Rp; baris per bulan
	 * atau per kategori; grafik batang per bulan.
	 */
	import { api } from '#lib/util/api.ts';
	import { addDays, date as fdate, money, num, short } from '#lib/util/format.ts';
	import { IDUL_FITRI, LEBARAN_DAYS, LEBARAN_MONTH } from '#lib/domain/idul-fitri.ts';
	import type { LebaranReport } from '#lib/server/toko-report-lebaran.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';
	import { byCompare, tintCols } from '#lib/components/data/tints.ts';
	import DateInput from '#lib/components/ui/DateInput.svelte';
	import Delta from '#lib/components/chart/Delta.svelte';

	/** `report` = data yang sedang tampil, dibagikan ke Analisa Otomatis di halaman yang sama */
	let { year, storeId, location, report = $bindable(null) }: { year: number; storeId: string; location: string; report?: LebaranReport | null } = $props();

	const prevYear = $derived(year - 1);

	/* ---------------- tanggal acuan per tahun (bebas dipilih, default Idul Fitri versi pemerintah, disimpan di browser) ---------------- */
	type Range = { from: string; to: string };
	const STORE_KEY = 'report-penjualan:lebaran-tanggal';
	function readOverrides(): Record<number, string> {
		try {
			return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}');
		} catch {
			return {};
		}
	}
	let overrides = $state<Record<number, string>>(readOverrides());
	/** tanggal acuan (hari raya) Th Lalu & Th Skr; periode = LEBARAN_DAYS hari sebelumnya s.d. H-1 */
	const lebaran = $derived(overrides[year] ?? IDUL_FITRI[year] ?? '');
	const prevLebaran = $derived(overrides[prevYear] ?? IDUL_FITRI[prevYear] ?? '');
	const rangeOf = (lb: string): Range => (lb ? { from: addDays(lb, -LEBARAN_DAYS), to: addDays(lb, -1) } : { from: '', to: '' });
	const cur = $derived(rangeOf(lebaran));
	const prv = $derived(rangeOf(prevLebaran));
	function setDate(y: number, v: string) {
		const next = { ...overrides };
		if (!v || v === IDUL_FITRI[y]) delete next[y];
		else next[y] = v;
		overrides = next;
		try {
			localStorage.setItem(STORE_KEY, JSON.stringify(next));
		} catch {
			/* penyimpanan browser tidak tersedia: tetap dipakai selama halaman terbuka */
		}
	}
	const edited = $derived(overrides[year] != null || overrides[prevYear] != null);
	/** pesan bila tanggal belum diisi */
	const invalid = $derived(!prevLebaran ? 'Isi tanggal Idul Fitri Th Lalu untuk menampilkan perbandingan.' : !lebaran ? 'Isi tanggal Idul Fitri Th Skr untuk menampilkan perbandingan.' : '');

	/* ---------------- data ---------------- */
	let data = $state<LebaranReport | null>(null);
	let loading = $state(false);
	let error = $state('');
	let requestNo = 0;
	$effect(() => {
		const [c, p, bad] = [cur, prv, invalid];
		const current = ++requestNo;
		if (bad) {
			data = report = null;
			loading = false;
			error = '';
			return;
		}
		const params = new URLSearchParams({ mode: 'lebaran', year: String(year), store: storeId, from: c.from, to: c.to, pfrom: p.from, pto: p.to });
		loading = true;
		error = '';
		api<LebaranReport>(`/api/toko/report-penjualan?${params}`)
			.then((result) => {
				if (current === requestNo) data = report = result;
			})
			.catch((e: unknown) => {
				if (current === requestNo) error = e instanceof Error ? e.message : 'Perbandingan Idul Fitri gagal dimuat';
			})
			.finally(() => {
				if (current === requestNo) loading = false;
			});
		return () => {
			requestNo++;
		};
	});

	let measure = $state<'qty' | 'amt'>('qty');
	let view = $state<'month' | 'kat'>('month');
	const fmt = $derived(measure === 'qty' ? num : money);
	const fmtShort = $derived(measure === 'qty' ? (v: number) => num(v) : short);

	/** hari ke-d dari akhir periode tahun terpilih (1 = tanggal akhir) ada di periode & sudah terjadi? */
	const done = (d: number) => !!data && d >= 1 && d <= data.days && addDays(data.lebaran, -d) <= data.asOf;
	/** periode terpanjang dari kedua tahun → jumlah "bulan" (30 hari dihitung mundur dari akhir periode) */
	const span = $derived(data ? Math.max(data.days, data.prevDays) : LEBARAN_DAYS);
	const PERIODS = $derived(Math.max(1, Math.ceil(span / LEBARAN_MONTH)));
	const pct = (cur: number, prev: number) => (prev ? ((cur - prev) / Math.abs(prev)) * 100 : null);
	const dShort = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' });
	const dmy = (s: string) => dShort.format(new Date(s + 'T00:00:00'));

	/** nilai per hari ke-d (indeks 1–LEBARAN_DAYS) per tahun & per kategori */
	const daily = $derived.by(() => {
		const cur = Array(span + 1).fill(0);
		const prev = Array(span + 1).fill(0);
		const kat = new Map<string, { cur: number; prev: number; prevSame: number }>();
		if (!data) return { cur, prev, kat };
		for (const [yi, d, k, qty, amt] of data.rows) {
			const v = measure === 'qty' ? qty : amt;
			let e = kat.get(k);
			if (!e) kat.set(k, (e = { cur: 0, prev: 0, prevSame: 0 }));
			if (yi === 0) {
				if (done(d)) ((cur[d] += v), (e.cur += v));
			} else {
				prev[d] += v;
				e.prev += v;
				if (done(d)) e.prevSame += v;
			}
		}
		return { cur, prev, kat };
	});

	type MonthRow = { id: string; i: number; label: string; range: string; curDates: string; prevDates: string; cur: number | null; prev: number; pct: number | null; diff: number | null; partial: boolean };
	const months = $derived.by<MonthRow[]>(() => {
		if (!data) return [];
		const { cur, prev } = daily;
		const lb = data;
		/** tanggal hari ke-hi s.d. ke-lo dari akhir periode (dipotong ke panjang periode tahun itu) */
		const dates = (end: string, days: number, hi: number, lo: number) => (lo > days ? '–' : `${dmy(addDays(end, -Math.min(hi, days)))} – ${dmy(addDays(end, -lo))}`);
		return Array.from({ length: PERIODS }, (_, i) => {
			const lo = LEBARAN_MONTH * (PERIODS - 1 - i) + 1; // hari terdekat ke akhir periode
			const hi = Math.min(span, lo + LEBARAN_MONTH - 1); // hari paling jauh di bulan ini
			const inCur = Math.max(0, Math.min(hi, lb.days) - lo + 1);
			let c = 0, p = 0, pSame = 0, n = 0;
			for (let d = lo; d <= hi; d++) {
				p += prev[d];
				if (done(d)) ((c += cur[d]), (pSame += prev[d]), n++);
			}
			return {
				id: `m${i}`,
				i,
				label: `Bulan -${PERIODS - i}`,
				range: `H-${hi} s.d. H-${lo}`,
				curDates: dates(lb.lebaran, lb.days, hi, lo),
				prevDates: dates(lb.prevLebaran, lb.prevDays, hi, lo),
				cur: n ? c : null,
				prev: p,
				pct: n ? pct(c, pSame) : null,
				diff: n ? c - pSame : null,
				partial: n > 0 && n < inCur
			};
		});
	});

	type KatRow = { id: string; kat: string; cur: number; prev: number; pct: number | null; diff: number; share: number };
	const curTotal = $derived(daily.cur.reduce((t, v) => t + v, 0));
	const prevTotal = $derived(daily.prev.reduce((t, v) => t + v, 0));
	const prevSame = $derived(daily.prev.reduce((t, v, d) => t + (d && done(d) ? v : 0), 0));
	const started = $derived(!!data && done(data.days));
	const complete = $derived(!!data && done(1));
	const kats = $derived<KatRow[]>(
		[...daily.kat.entries()]
			.map(([kat, e]) => ({ id: kat, kat, cur: e.cur, prev: e.prev, pct: started ? pct(e.cur, e.prevSame) : null, diff: e.cur - e.prevSame, share: curTotal ? (e.cur / curTotal) * 100 : 0 }))
			.sort((a, b) => b.cur - a.cur || b.prev - a.prev || a.kat.localeCompare(b.kat))
	);
	const totalPct = $derived(started ? pct(curTotal, prevSame) : null);
	const peak = (key: 'cur' | 'prev') => months.reduce<MonthRow | null>((best, m) => ((m[key] ?? 0) > ((best?.[key] as number) ?? 0) ? m : best), null);
	const peakCur = $derived(peak('cur'));
	const peakPrev = $derived(peak('prev'));

	/* ---------------- tabel ---------------- */
	const monthCols = $derived(tintCols<MonthRow>([
		{ key: 'label', label: 'Bulan', value: (r) => r.i, cell: monthLabel, filter: false },
		{ key: 'prevDates', label: `Tanggal ${prevYear}`, value: (r) => r.prevDates, sortable: false, filter: false, class: 'text-stone-500' },
		{ key: 'prev', label: String(prevYear), align: 'right', value: (r) => r.prev, format: (v) => fmt(v), sum: true, filter: false },
		{ key: 'curDates', label: `Tanggal ${year}`, value: (r) => r.curDates, sortable: false, filter: false, class: 'text-stone-500' },
		{ key: 'cur', label: String(year), align: 'right', value: (r) => r.cur ?? '', cell: monthCur, sum: true, filter: false, class: 'font-semibold' },
		{ key: 'pct', label: '± %', align: 'right', value: (r) => r.pct ?? '', cell: monthPct, filter: false },
		{ key: 'diff', label: 'Selisih', align: 'right', value: (r) => r.diff ?? '', format: (v) => (v === '' ? '' : (v > 0 ? '+' : '') + fmt(v)), sum: true, filter: false }
	], byCompare(['prevDates', 'prev'], ['curDates', 'cur'])));	const katCols = $derived(tintCols<KatRow>([
		{ key: 'kat', label: 'Kategori', value: (r) => r.kat, filter: false },
		{ key: 'prev', label: String(prevYear), align: 'right', value: (r) => r.prev, format: (v) => fmt(v), sum: true, filter: false },
		{ key: 'cur', label: String(year), align: 'right', value: (r) => r.cur, format: (v) => fmt(v), sum: true, filter: false, class: 'font-semibold' },
		{ key: 'pct', label: '± %', align: 'right', value: (r) => r.pct ?? '', cell: katPct, filter: false },
		{ key: 'diff', label: 'Selisih', align: 'right', value: (r) => r.diff, format: (v) => (v > 0 ? '+' : '') + fmt(v), sum: true, filter: false },
		{ key: 'share', label: `Porsi ${year}`, align: 'right', value: (r) => r.share, format: (v) => `${num(Math.round(v * 10) / 10)}%`, filter: false }
	], byCompare(['prevDates', 'prev'], ['curDates', 'cur'])));
	/* ---------------- grafik batang per bulan ---------------- */
	let width = $state(0);
	const H = 220;
	const PAD = { l: 48, r: 8, t: 12, b: 34 };
	const maxVal = $derived(Math.max(1, ...months.map((m) => Math.max(m.prev, m.cur ?? 0))));
	const ticks = $derived.by(() => {
		const raw = maxVal / 4;
		const mag = 10 ** Math.floor(Math.log10(raw));
		const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
		const n = Math.ceil(maxVal / step);
		return Array.from({ length: n + 1 }, (_, i) => i * step);
	});
	const top = $derived(ticks[ticks.length - 1] || 1);
	const plotW = $derived(Math.max(0, width - PAD.l - PAD.r));
	const band = $derived(plotW / PERIODS);
	const barW = $derived(Math.max(4, Math.min(56, (band - 24) / 2)));
	const yOf = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - v / top);
	/** batang dengan ujung atas membulat 4px, menempel di garis dasar */
	function bar(x: number, v: number) {
		const y0 = yOf(0);
		const h = Math.max(0, y0 - yOf(v));
		if (h <= 0) return '';
		const r = Math.min(4, barW / 2, h);
		return `M${x},${y0}V${y0 - h + r}Q${x},${y0 - h} ${x + r},${y0 - h}H${x + barW - r}Q${x + barW},${y0 - h} ${x + barW},${y0 - h + r}V${y0}Z`;
	}
	let hover = $state<number | null>(null);
	const hm = $derived(hover == null ? null : months[hover]);
</script>

{#snippet monthLabel(r: MonthRow)}<span class="font-medium">{r.label}</span> <span class="text-xs text-stone-400">{r.range}{r.partial ? ' · berjalan' : ''}</span>{/snippet}
{#snippet monthCur(r: MonthRow)}{#if r.cur == null}<span class="text-xs text-stone-400">belum</span>{:else}{fmt(r.cur)}{/if}{/snippet}
{#snippet monthPct(r: MonthRow)}{#if r.pct != null}<Delta value={r.pct} size="xs" />{:else if r.cur}<span class="text-xs text-stone-400">baru</span>{/if}{/snippet}
{#snippet katPct(r: KatRow)}{#if r.pct != null}<Delta value={r.pct} size="xs" />{:else if r.cur}<span class="text-xs text-stone-400">baru</span>{/if}{/snippet}

{#snippet seg<K extends string>(opts: { key: K; label: string }[], value: K, set: (k: K) => void, label: string)}
	<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label={label}>
		{#each opts as o (o.key)}
			<button
				type="button"
				class="h-8 rounded-[10px] px-3 text-sm font-medium whitespace-nowrap transition {value === o.key ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}"
				aria-pressed={value === o.key}
				onclick={() => set(o.key)}>{o.label}</button
			>
		{/each}
	</div>
{/snippet}

<section class="card overflow-clip">
	<div class="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div>
			<h2 class="font-semibold">Perbandingan Menjelang Idul Fitri</h2>
			<p class="text-xs text-stone-500">{location} · periode menjelang Idul Fitri · {year} vs {prevYear} · {measure === 'qty' ? 'qty (pcs)' : 'nilai jual (Rp)'}</p>
		</div>
		<div class="no-print flex flex-wrap items-center gap-2">
			<span class="text-xs text-stone-500">Isi:</span>
			{@render seg([{ key: 'qty', label: 'Qty' }, { key: 'amt', label: 'Rp' }], measure, (k) => (measure = k), 'Isi perbandingan')}
			<span class="ml-1 text-xs text-stone-500">Baris:</span>
			{@render seg([{ key: 'month', label: 'Per Bulan' }, { key: 'kat', label: 'Per Kategori' }], view, (k) => (view = k), 'Baris perbandingan')}
		</div>
	</div>

	<div class="no-print flex flex-wrap items-end gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		{#each [{ y: prevYear, lb: prevLebaran, r: prv, name: 'Idul Fitri Th Lalu' }, { y: year, lb: lebaran, r: cur, name: 'Idul Fitri Th Skr' }] as it (it.y)}
			<label class="block w-48">
				<span class="mb-1 block text-xs text-stone-500">{it.name}</span>
				<DateInput value={it.lb} compact ariaLabel="Tanggal {it.name}" onchange={(v) => setDate(it.y, v)} />
				{#if it.r.from}<span class="mt-1 block text-[11px] text-stone-400">periode {fdate(it.r.from)} – {fdate(it.r.to)}</span>{/if}
			</label>
		{/each}
		{#if edited}
			<button type="button" class="btn btn-ghost btn-sm" onclick={() => (setDate(year, ''), setDate(prevYear, ''))}>Kembalikan tanggal Idul Fitri</button>
		{/if}
		{#if loading && data}<span class="text-xs text-stone-400">Memperbarui…</span>{/if}
	</div>

	{#if invalid}
		<div class="p-6 text-center text-sm text-stone-500">{invalid}</div>
	{:else if error}
		<div class="p-4 text-sm text-rose-600">{error}</div>
	{:else if loading && !data}
		<div class="p-8 text-center text-sm text-stone-500">Memuat perbandingan Idul Fitri…</div>
	{:else if data}
		<div class="grid grid-cols-2 gap-3 p-3 lg:grid-cols-4">
			<div class="rounded-xl bg-stone-50 p-3 dark:bg-stone-800/50">
				<p class="text-xs text-stone-500">{prevYear} · {num(data.prevDays)} hari</p>
				<p class="mt-1 text-lg font-semibold tabular-nums" title={fmt(prevTotal)}>{fmtShort(prevTotal)}</p>
				<p class="text-[11px] text-stone-400">{fdate(data.prevFrom)} – {fdate(data.prevTo)}</p>
			</div>
			<div class="rounded-xl bg-stone-50 p-3 dark:bg-stone-800/50">
				<p class="text-xs text-stone-500">{year} · {num(data.days)} hari{complete ? '' : ' (s.d. hari ini)'}</p>
				<p class="mt-1 text-lg font-semibold tabular-nums" title={fmt(curTotal)}>{started ? fmtShort(curTotal) : '—'}</p>
				<p class="text-[11px] text-stone-400">{fdate(data.from)} – {fdate(data.to)}</p>
			</div>
			<div class="rounded-xl bg-stone-50 p-3 dark:bg-stone-800/50">
				<p class="text-xs text-stone-500">Naik / turun</p>
				<p class="mt-1 text-lg font-semibold"><Delta value={totalPct} /></p>
				<p class="text-[11px] text-stone-400">{started ? `${curTotal - prevSame >= 0 ? '+' : ''}${fmtShort(curTotal - prevSame)} vs ${prevYear}${complete ? '' : ' (hari yang sama)'}` : `belum ada data ${year}`}</p>
			</div>
			<div class="rounded-xl bg-stone-50 p-3 dark:bg-stone-800/50">
				<p class="text-xs text-stone-500">Bulan puncak {year}</p>
				<p class="mt-1 text-lg font-semibold">{peakCur ? peakCur.label : '—'}</p>
				<p class="text-[11px] text-stone-400">{prevYear}: {peakPrev ? peakPrev.label : '—'}</p>
			</div>
		</div>

		<!-- grafik: batang per bulan menjelang Lebaran, tahun lalu (abu-abu) vs tahun terpilih -->
		<div class="px-3 pb-3">
			<div class="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-500">
				<span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-muted)"></span>{prevYear}</span>
				<span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-1)"></span>{year}</span>
			</div>
			<div class="relative" bind:clientWidth={width} role="img" aria-label="Penjualan per bulan menjelang Idul Fitri, {prevYear} vs {year}">
				{#if width}
					<svg {width} height={H} class="block overflow-visible">
						{#each ticks as t (t)}
							<line x1={PAD.l} x2={width - PAD.r} y1={yOf(t)} y2={yOf(t)} stroke="var(--viz-grid)" stroke-width="1" />
							<text x={PAD.l - 6} y={yOf(t) + 3.5} text-anchor="end" class="fill-stone-400 text-[10px] tabular-nums">{measure === 'qty' ? num(t) : short(t)}</text>
						{/each}
						{#each months as m (m.id)}
							{@const x0 = PAD.l + band * m.i + (band - barW * 2 - 2) / 2}
							{#if hover === m.i}<rect x={PAD.l + band * m.i} y={PAD.t} width={band} height={H - PAD.t - PAD.b} class="fill-stone-100 dark:fill-stone-800/60" />{/if}
							<path d={bar(x0, m.prev)} fill="var(--viz-muted)" />
							{#if m.cur != null}<path d={bar(x0 + barW + 2, m.cur)} fill="var(--viz-1)" />{/if}
							<text x={PAD.l + band * (m.i + 0.5)} y={H - PAD.b + 14} text-anchor="middle" class="fill-stone-500 text-[11px] font-medium">{m.label}</text>
							<text x={PAD.l + band * (m.i + 0.5)} y={H - PAD.b + 27} text-anchor="middle" class="fill-stone-400 text-[10px]">{m.range}</text>
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<rect x={PAD.l + band * m.i} y={PAD.t} width={band} height={H - PAD.t} fill="transparent" onmouseenter={() => (hover = m.i)} onmouseleave={() => (hover = null)} />
						{/each}
					</svg>
					{#if hm}
						<div
							class="pointer-events-none absolute top-1 z-10 w-60 rounded-xl border border-stone-200 bg-white p-2.5 text-xs shadow-lg dark:border-stone-700 dark:bg-stone-900"
							style="left:{Math.min(Math.max(0, PAD.l + band * (hm.i + 0.5) - 120), width - 240)}px"
						>
							<p class="font-medium">{hm.label} sebelum Idul Fitri <span class="font-normal text-stone-400">({hm.range})</span></p>
							<div class="mt-1.5 grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1">
								<span class="size-2.5 rounded-[3px]" style="background:var(--viz-muted)"></span>
								<span class="text-stone-500">{prevYear} · {hm.prevDates}</span>
								<span class="text-right font-medium tabular-nums">{fmt(hm.prev)}</span>
								<span class="size-2.5 rounded-[3px]" style="background:var(--viz-1)"></span>
								<span class="text-stone-500">{year} · {hm.curDates}</span>
								<span class="text-right font-medium tabular-nums">{hm.cur == null ? 'belum' : fmt(hm.cur)}</span>
							</div>
							{#if hm.pct != null}<p class="mt-1.5 flex items-center gap-1.5 border-t border-stone-100 pt-1.5 dark:border-stone-800"><Delta value={hm.pct} size="xs" /><span class="text-stone-400">vs {prevYear}{hm.partial ? ' (hari yang sama)' : ''}</span></p>{/if}
						</div>
					{/if}
				{/if}
			</div>
		</div>

		<div class="border-t border-stone-100 dark:border-stone-800">
			{#key measure}
				{#if view === 'month'}
					<DataTable
						id="report-penjualan:lebaran-bulan"
						rows={months}
						columns={monthCols}
						search={false}
						selectable={false}
						rowKey={(r) => r.id}
						exportName="Menjelang Idul Fitri per Bulan {prevYear} vs {year} {location}"
						maxHeight="none"
					/>
				{:else}
					<DataTable
						id="report-penjualan:lebaran-kategori"
						rows={kats}
						columns={katCols}
						selectable={false}
						rowKey={(r) => r.id}
						initialSort={{ key: 'cur', dir: -1 }}
						searchPlaceholder="Cari kategori…"
						exportName="Menjelang Idul Fitri per Kategori {prevYear} vs {year} {location}"
						empty="Tidak ada penjualan menjelang Idul Fitri {prevYear} maupun {year}"
						maxHeight="none"
					/>
				{/if}
			{/key}
		</div>
	{/if}
</section>
<p class="no-print mt-2 text-xs text-stone-400">
	Periode = {LEBARAN_DAYS} hari sebelum tanggal Idul Fitri Th Lalu / Th Skr s.d. H-1, hari raya tidak ikut; tanggalnya bebas dipilih di atas (default tanggal versi pemerintah). Tiap bulan = {LEBARAN_MONTH} hari dihitung mundur dari tanggal akhir periode (H-1 = tanggal akhir; Bulan -1 = H-30 s.d. H-1, Bulan -2 = H-60 s.d. H-31, …), jadi dibanding bulan yang sama menjelang Idul Fitri tahun lalu walau tanggal kalendernya bergeser. Nilai jual = qty × harga − diskon per baris (nota JUAL, tanpa nota batal); toko & brand sama untuk kedua tahun.
	{#if data && !complete}Tahun {year} belum lengkap: ± % hanya membandingkan hari yang sudah lewat dengan hari yang sama tahun lalu.{/if}
</p>
