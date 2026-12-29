<script lang="ts">
	/**
	 * Perbandingan penjualan satu bulan vs satu bulan lain (Bulan 1 vs Bulan 2, bebas dipilih), disejajarkan per tanggal.
	 * Tampilan sama dengan kartu Perbandingan Menjelang Idul Fitri: ringkasan, grafik batang & tabel per 10 hari (tgl 1–10, 11–20,
	 * 21–akhir) atau per kategori (grafik & tabel ikut pilihan); isi Qty / Rp. Default: Bulan 2 = bulan terakhir tahun terpilih (bulan ini bila tahun berjalan),
	 * Bulan 1 = bulan yang sama tahun sebelumnya. Data dari /api/toko/report-penjualan?mode=lebaran (periode bebas, per hari).
	 * Bulan yang masih berjalan: ± % dibanding tanggal yang sama saja.
	 */
	import { api } from '#lib/util/api.ts';
	import { addDays, money, num, short } from '#lib/util/format.ts';
	import type { LebaranReport } from '#lib/server/toko-report-lebaran.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';
	import { byCompare, tintCols } from '#lib/components/data/tints.ts';
	import Select from '#lib/components/ui/Select.svelte';
	import Delta from '#lib/components/chart/Delta.svelte';

	let { year, storeId, location }: { year: number; storeId: string; location: string } = $props();

	const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
	const pad = (n: number) => String(n).padStart(2, '0');
	const now = new Date();
	const thisMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
	/** "2026-12" → "Desember 2026" */
	const monthName = (ym: string) => (ym ? `${MONTH_NAMES[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}` : '—');
	const lastDayOf = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();

	/* ---------------- pilihan bulan ---------------- */
	/** pilihan: Jan (tahun terpilih − 3) s.d. bulan ini, terbaru dulu */
	const monthOptions = $derived.by(() => {
		const out: { value: string; label: string }[] = [];
		for (let y = Math.max(year, now.getFullYear()); y >= year - 3; y--)
			for (let m = 12; m >= 1; m--) {
				const v = `${y}-${pad(m)}`;
				if (v <= thisMonth) out.push({ value: v, label: monthName(v) });
			}
		return out;
	});
	const defaultM2 = $derived(year === now.getFullYear() ? thisMonth : `${year}-12`);
	let pick1 = $state<string | null>(null);
	let pick2 = $state<string | null>(null);
	// ganti tahun di filter atas → kembali ke default
	$effect(() => {
		void year;
		pick1 = pick2 = null;
	});
	const m2 = $derived(pick2 ?? defaultM2);
	const m1 = $derived(pick1 ?? `${+m2.slice(0, 4) - 1}-${m2.slice(5, 7)}`);

	/* ---------------- data ---------------- */
	let data = $state<LebaranReport | null>(null);
	let loading = $state(false);
	let error = $state('');
	let requestNo = 0;
	$effect(() => {
		const [a, b] = [m1, m2];
		const current = ++requestNo;
		const params = new URLSearchParams({
			mode: 'lebaran',
			year: String(year),
			store: storeId,
			from: `${b}-01`,
			to: `${b}-${pad(lastDayOf(b))}`,
			pfrom: `${a}-01`,
			pto: `${a}-${pad(lastDayOf(a))}`
		});
		loading = true;
		error = '';
		api<LebaranReport>(`/api/toko/report-penjualan?${params}`)
			.then((result) => {
				if (current === requestNo) data = result;
			})
			.catch((e: unknown) => {
				if (current === requestNo) error = e instanceof Error ? e.message : 'Perbandingan per bulan gagal dimuat';
			})
			.finally(() => {
				if (current === requestNo) loading = false;
			});
		return () => {
			requestNo++;
		};
	});

	let measure = $state<'qty' | 'amt'>('qty');
	let view = $state<'dekad' | 'kat'>('dekad');
	const fmt = $derived(measure === 'qty' ? num : money);
	const fmtShort = $derived(measure === 'qty' ? (v: number) => num(v) : short);
	const pct = (cur: number, prev: number) => (prev ? ((cur - prev) / Math.abs(prev)) * 100 : null);
	/** label ± % di grafik, mis. "+12%" / "−8%" */
	const fmtPct = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v)).toLocaleString('id-ID')}%`;

	/** bulan yang tampil di data (data bisa tertinggal sesaat saat pilihan berganti) */
	const b1 = $derived(data ? data.prevFrom.slice(0, 7) : m1);
	const b2 = $derived(data ? data.from.slice(0, 7) : m2);
	const len1 = $derived(data?.prevDays ?? 31);
	const len2 = $derived(data?.days ?? 31);
	const asOf = $derived(data?.asOf ?? '');
	/** tanggal t di bulan ym sudah terjadi? */
	const done = (ym: string, len: number, t: number) => t <= len && `${ym}-${pad(t)}` <= asOf;
	/** tanggal yang dibandingkan: sudah terjadi di kedua bulan (bulan berjalan → s.d. hari ini) */
	const cmp = (t: number) => done(b1, len1, t) && done(b2, len2, t);
	const running = $derived(!!data && !done(b2, len2, len2));
	const runDay = $derived(running && asOf.slice(0, 7) === b2 ? +asOf.slice(8, 10) : 0);

	/** nilai per tanggal (1–31) per bulan & per kategori */
	const agg = $derived.by(() => {
		const one = Array(32).fill(0);
		const two = Array(32).fill(0);
		const kat = new Map<string, { one: number[]; two: number[] }>();
		if (!data) return { one, two, kat };
		for (const [yi, d, k, qty, amt] of data.rows) {
			const v = measure === 'qty' ? qty : amt;
			const t = +addDays(yi === 0 ? data.lebaran : data.prevLebaran, -d).slice(8, 10);
			let e = kat.get(k);
			if (!e) kat.set(k, (e = { one: Array(32).fill(0), two: Array(32).fill(0) }));
			(yi === 0 ? two : one)[t] += v;
			(yi === 0 ? e.two : e.one)[t] += v;
		}
		return { one, two, kat };
	});
	const sumIf = (a: number[], ok: (t: number) => boolean) => a.reduce((s, v, t) => s + (t && ok(t) ? v : 0), 0);

	/** per 10 hari: tgl 1–10, 11–20, 21–akhir bulan */
	const DEKAD = [
		{ from: 1, to: 10 },
		{ from: 11, to: 20 },
		{ from: 21, to: 31 }
	];
	type DekadRow = { id: string; i: number; label: string; one: number | null; two: number | null; pct: number | null; diff: number | null; partial: boolean };
	const dekads = $derived.by<DekadRow[]>(() => {
		if (!data) return [];
		const { one, two } = agg;
		return DEKAD.map(({ from, to }, i) => {
			const in1 = (t: number) => t >= from && t <= to && done(b1, len1, t);
			const in2 = (t: number) => t >= from && t <= to && done(b2, len2, t);
			const inCmp = (t: number) => t >= from && t <= to && cmp(t);
			const n2 = Array.from({ length: to - from + 1 }, (_, k) => from + k).filter((t) => t <= len2);
			const done2 = n2.filter((t) => done(b2, len2, t)).length;
			const started2 = done2 > 0;
			const c1 = sumIf(one, inCmp);
			const c2 = sumIf(two, inCmp);
			const end = Math.max(len1, len2);
			return {
				id: `d${i}`,
				i,
				label: `Tgl ${from}–${i === 2 ? end : to}`,
				one: sumIf(one, in1),
				two: started2 ? sumIf(two, in2) : null,
				pct: started2 ? pct(c2, c1) : null,
				diff: started2 ? c2 - c1 : null,
				partial: started2 && done2 < n2.length
			};
		});
	});
	const total1 = $derived(sumIf(agg.one, (t) => done(b1, len1, t)));
	const total2 = $derived(sumIf(agg.two, (t) => done(b2, len2, t)));
	const cmp1 = $derived(sumIf(agg.one, cmp));
	const cmp2 = $derived(sumIf(agg.two, cmp));
	const started = $derived(!!data && done(b2, len2, 1));
	const totalPct = $derived(started ? pct(cmp2, cmp1) : null);

	type KatRow = { id: string; kat: string; one: number; two: number; pct: number | null; diff: number; share: number };
	const kats = $derived<KatRow[]>(
		[...agg.kat.entries()]
			.map(([kat, e]) => {
				const one = sumIf(e.one, (t) => done(b1, len1, t));
				const two = sumIf(e.two, (t) => done(b2, len2, t));
				const c1 = sumIf(e.one, cmp);
				const c2 = sumIf(e.two, cmp);
				return { id: kat, kat, one, two, pct: started ? pct(c2, c1) : null, diff: c2 - c1, share: total2 ? (two / total2) * 100 : 0 };
			})
			.sort((a, b) => b.two - a.two || b.one - a.one || a.kat.localeCompare(b.kat))
	);
	const peak = (key: 'one' | 'two') => dekads.reduce<DekadRow | null>((best, r) => ((r[key] ?? 0) > ((best?.[key] as number) ?? 0) ? r : best), null);
	const peak1 = $derived(peak('one'));
	const peak2 = $derived(peak('two'));

	/* ---------------- tabel ---------------- */
	const dekadCols = $derived(tintCols<DekadRow>([
		{ key: 'label', label: '10 Hari', value: (r) => r.i, cell: dekadLabel, filter: false },
		{ key: 'one', label: `Bulan 1 · ${monthName(b1)}`, align: 'right', value: (r) => r.one ?? '', format: (v) => (v === '' ? '' : fmt(v)), sum: true, filter: false },
		{ key: 'two', label: `Bulan 2 · ${monthName(b2)}`, align: 'right', value: (r) => r.two ?? '', cell: twoCell, sum: true, filter: false, class: 'font-semibold' },
		{ key: 'pct', label: '± %', align: 'right', value: (r) => r.pct ?? '', cell: dekadPct, filter: false },
		{ key: 'diff', label: 'Selisih', align: 'right', value: (r) => r.diff ?? '', format: (v) => (v === '' ? '' : (v > 0 ? '+' : '') + fmt(v)), sum: true, filter: false }
	], byCompare(['one'], ['two'])));
	const katCols = $derived(tintCols<KatRow>([
		{ key: 'kat', label: 'Kategori', value: (r) => r.kat, filter: false },
		{ key: 'one', label: `Bulan 1 · ${monthName(b1)}`, align: 'right', value: (r) => r.one, format: (v) => fmt(v), sum: true, filter: false },
		{ key: 'two', label: `Bulan 2 · ${monthName(b2)}`, align: 'right', value: (r) => r.two, format: (v) => fmt(v), sum: true, filter: false, class: 'font-semibold' },
		{ key: 'pct', label: '± %', align: 'right', value: (r) => r.pct ?? '', cell: katPct, filter: false },
		{ key: 'diff', label: 'Selisih', align: 'right', value: (r) => r.diff, format: (v) => (v > 0 ? '+' : '') + fmt(v), sum: true, filter: false },
		{ key: 'share', label: 'Porsi Bulan 2', align: 'right', value: (r) => r.share, format: (v) => `${num(Math.round(v * 10) / 10)}%`, filter: false }
	], byCompare(['one'], ['two'])));

	/* ---------------- grafik batang: per 10 hari atau per kategori (ikut pilihan Baris) ---------------- */
	/** kategori di grafik: terbesar dulu, sisanya digabung "Lainnya" supaya batang tetap terbaca */
	const MAX_KAT = 12;
	type Bar = { id: string; label: string; one: number | null; two: number | null; pct: number | null; note: string };
	const bars = $derived.by<Bar[]>(() => {
		if (view === 'dekad') return dekads.map((r) => ({ id: r.id, label: r.label, one: r.one, two: r.two, pct: r.pct, note: r.partial ? `berjalan, s.d. tgl ${runDay}` : '' }));
		const top = kats.slice(0, MAX_KAT).map((r) => ({ id: r.id, label: r.kat, one: r.one, two: r.two, pct: r.pct, note: '' }));
		const rest = kats.slice(MAX_KAT);
		if (rest.length) {
			const o = rest.reduce((t, r) => t + r.one, 0);
			const w = rest.reduce((t, r) => t + r.two, 0);
			const d = rest.reduce((t, r) => t + r.diff, 0);
			top.push({ id: '\u0000lain', label: `Lainnya (${rest.length})`, one: o, two: w, pct: started && w - d ? pct(w, w - d) : null, note: '' });
		}
		return top;
	});
	let width = $state(0);
	const H = 220;
	const PAD = { l: 48, r: 8, t: 24, b: 34 };
	const maxVal = $derived(Math.max(1, ...bars.map((r) => Math.max(r.one ?? 0, r.two ?? 0))));
	const ticks = $derived.by(() => {
		const raw = maxVal / 4;
		const mag = 10 ** Math.floor(Math.log10(raw));
		const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
		const n = Math.ceil(maxVal / step);
		return Array.from({ length: n + 1 }, (_, i) => i * step);
	});
	const top = $derived(ticks[ticks.length - 1] || 1);
	const plotW = $derived(Math.max(0, width - PAD.l - PAD.r));
	const band = $derived(plotW / Math.max(1, bars.length));
	const barW = $derived(Math.max(3, Math.min(48, (band - 12) / 2)));
	const yOf = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - v / top);
	/** batang dengan ujung atas membulat, menempel di garis dasar */
	function bar(x: number, v: number) {
		const y0 = yOf(0);
		const h = Math.max(0, y0 - yOf(v));
		if (h <= 0) return '';
		const r = Math.min(4, barW / 2, h);
		return `M${x},${y0}V${y0 - h + r}Q${x},${y0 - h} ${x + r},${y0 - h}H${x + barW - r}Q${x + barW},${y0 - h} ${x + barW},${y0 - h + r}V${y0}Z`;
	}
	/** label sumbu dipotong bila sempit */
	const axisLabel = (s: string) => {
		const max = Math.max(4, Math.floor(band / 6.5));
		return s.length > max ? s.slice(0, max - 1) + '…' : s;
	};
	let hover = $state<number | null>(null);
	const hd = $derived(hover == null ? null : bars[hover]);
</script>

{#snippet dekadLabel(r: DekadRow)}<span class="font-medium">{r.label}</span>{#if r.partial}<span class="text-xs text-stone-400"> · berjalan, s.d. tgl {runDay}</span>{/if}{/snippet}
{#snippet twoCell(r: DekadRow)}{#if r.two == null}<span class="text-xs text-stone-400">belum</span>{:else}{fmt(r.two)}{/if}{/snippet}
{#snippet dekadPct(r: DekadRow)}{#if r.pct != null}<Delta value={r.pct} size="xs" />{:else if r.two}<span class="text-xs text-stone-400">baru</span>{/if}{/snippet}
{#snippet katPct(r: KatRow)}{#if r.pct != null}<Delta value={r.pct} size="xs" />{:else if r.two}<span class="text-xs text-stone-400">baru</span>{/if}{/snippet}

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
			<h2 class="font-semibold">Perbandingan per Bulan</h2>
			<p class="text-xs text-stone-500">{location} · Bulan 2 {monthName(m2)} vs Bulan 1 {monthName(m1)} · {view === 'dekad' ? 'per 10 hari' : 'per kategori'} · {measure === 'qty' ? 'qty (pcs)' : 'nilai jual (Rp)'}</p>
		</div>
		<div class="no-print flex flex-wrap items-center gap-2">
			<span class="text-xs text-stone-500">Isi:</span>
			{@render seg([{ key: 'qty', label: 'Qty' }, { key: 'amt', label: 'Rp' }], measure, (k) => (measure = k), 'Isi perbandingan per bulan')}
			<span class="ml-1 text-xs text-stone-500">Baris:</span>
			{@render seg([{ key: 'dekad', label: 'Per 10 Hari' }, { key: 'kat', label: 'Per Kategori' }], view, (k) => (view = k), 'Baris perbandingan per bulan')}
		</div>
	</div>

	<div class="no-print flex flex-wrap items-end gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div class="w-48">
			<Select id="pb-bulan1" value={m1} options={monthOptions} label="Bulan 1" compact onchange={(v) => (pick1 = String(v))} />
		</div>
		<div class="w-48">
			<Select id="pb-bulan2" value={m2} options={monthOptions} label="Bulan 2" compact onchange={(v) => (pick2 = String(v))} />
		</div>
		{#if pick1 || pick2}
			<button type="button" class="btn btn-ghost btn-sm" onclick={() => (pick1 = pick2 = null)}>Kembalikan default</button>
		{/if}
		{#if loading && data}<span class="text-xs text-stone-400">Memperbarui…</span>{/if}
	</div>

	{#if error}
		<div class="p-4 text-sm text-rose-600">{error}</div>
	{:else if loading && !data}
		<div class="p-8 text-center text-sm text-stone-500">Memuat perbandingan per bulan…</div>
	{:else if data}
		<div class="grid grid-cols-2 gap-3 p-3 lg:grid-cols-4">
			<div class="rounded-xl bg-stone-50 p-3 dark:bg-stone-800/50">
				<p class="text-xs text-stone-500">Bulan 1 · {monthName(b1)}</p>
				<p class="mt-1 text-lg font-semibold tabular-nums" title={fmt(total1)}>{fmtShort(total1)}</p>
				<p class="text-[11px] text-stone-400">tgl 1 – {len1}</p>
			</div>
			<div class="rounded-xl bg-stone-50 p-3 dark:bg-stone-800/50">
				<p class="text-xs text-stone-500">Bulan 2 · {monthName(b2)}{running ? ' (s.d. hari ini)' : ''}</p>
				<p class="mt-1 text-lg font-semibold tabular-nums" title={fmt(total2)}>{started ? fmtShort(total2) : '—'}</p>
				<p class="text-[11px] text-stone-400">tgl 1 – {runDay || len2}</p>
			</div>
			<div class="rounded-xl bg-stone-50 p-3 dark:bg-stone-800/50">
				<p class="text-xs text-stone-500">Naik / turun</p>
				<p class="mt-1 text-lg font-semibold"><Delta value={totalPct} /></p>
				<p class="text-[11px] text-stone-400">{started ? `${cmp2 - cmp1 >= 0 ? '+' : ''}${fmtShort(cmp2 - cmp1)} vs Bulan 1${running ? ' (tanggal yang sama)' : ''}` : 'Bulan 2 belum berjalan'}</p>
			</div>
			<div class="rounded-xl bg-stone-50 p-3 dark:bg-stone-800/50">
				<p class="text-xs text-stone-500">10 hari puncak Bulan 2</p>
				<p class="mt-1 text-lg font-semibold">{peak2 && peak2.two ? peak2.label : '—'}</p>
				<p class="text-[11px] text-stone-400">Bulan 1: {peak1 && peak1.one ? peak1.label : '—'}</p>
			</div>
		</div>

		<!-- grafik: batang per 10 hari / per kategori (ikut pilihan Baris), Bulan 1 (abu-abu) vs Bulan 2 -->
		<div class="px-3 pb-3">
			<div class="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-500">
				<span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-muted)"></span>Bulan 1 · {monthName(b1)}</span>
				<span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-1)"></span>Bulan 2 · {monthName(b2)}</span>
			</div>
			<div class="relative" bind:clientWidth={width} role="img" aria-label="Penjualan {view === 'dekad' ? 'per 10 hari' : 'per kategori'}, {monthName(b1)} vs {monthName(b2)}">
				{#if width}
					<svg {width} height={H} class="block overflow-visible">
						{#each ticks as t (t)}
							<line x1={PAD.l} x2={width - PAD.r} y1={yOf(t)} y2={yOf(t)} stroke="var(--viz-grid)" stroke-width="1" />
							<text x={PAD.l - 6} y={yOf(t) + 3.5} text-anchor="end" class="fill-stone-400 text-[10px] tabular-nums">{measure === 'qty' ? num(t) : short(t)}</text>
						{/each}
						{#each bars as r, i (r.id)}
							{@const x0 = PAD.l + band * i + (band - barW * 2 - 2) / 2}
							{#if hover === i}<rect x={PAD.l + band * i} y={PAD.t} width={band} height={H - PAD.t - PAD.b} class="fill-stone-100 dark:fill-stone-800/60" />{/if}
							{#if r.one != null}<path d={bar(x0, r.one)} fill="var(--viz-muted)" />{/if}
							{#if r.two != null}<path d={bar(x0 + barW + 2, r.two)} fill="var(--viz-1)" />{/if}
							<text x={PAD.l + band * (i + 0.5)} y={H - PAD.b + 14} text-anchor="middle" class="fill-stone-500 text-[10px] font-medium">{axisLabel(r.label)}</text>
							{#if r.pct != null && band >= 30}
								<!-- ± % Bulan 2 vs Bulan 1 di atas pasangan batang -->
								<text x={PAD.l + band * (i + 0.5)} y={yOf(Math.max(r.one ?? 0, r.two ?? 0)) - 6} text-anchor="middle" class="text-[10px] font-semibold tabular-nums {r.pct >= 0 ? 'fill-emerald-600 dark:fill-emerald-400' : 'fill-rose-600 dark:fill-rose-400'}">{fmtPct(r.pct)}</text>
							{/if}
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<rect x={PAD.l + band * i} y={PAD.t} width={band} height={H - PAD.t} fill="transparent" onmouseenter={() => (hover = i)} onmouseleave={() => (hover = null)} />
						{/each}
					</svg>
					{#if hd}
						<div
							class="pointer-events-none absolute top-1 z-10 w-60 rounded-xl border border-stone-200 bg-white p-2.5 text-xs shadow-lg dark:border-stone-700 dark:bg-stone-900"
							style="left:{Math.min(Math.max(0, PAD.l + band * (hover! + 0.5) - 120), width - 240)}px"
						>
							<p class="font-medium">{hd.label}{#if hd.note} <span class="font-normal text-stone-400">({hd.note})</span>{/if}</p>
							<div class="mt-1.5 grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1">
								<span class="size-2.5 rounded-[3px]" style="background:var(--viz-muted)"></span>
								<span class="text-stone-500">{monthName(b1)}</span>
								<span class="text-right font-medium tabular-nums">{hd.one == null ? '–' : fmt(hd.one)}</span>
								<span class="size-2.5 rounded-[3px]" style="background:var(--viz-1)"></span>
								<span class="text-stone-500">{monthName(b2)}</span>
								<span class="text-right font-medium tabular-nums">{hd.two == null ? 'belum' : fmt(hd.two)}</span>
							</div>
							{#if hd.pct != null}<p class="mt-1.5 flex items-center gap-1.5 border-t border-stone-100 pt-1.5 dark:border-stone-800"><Delta value={hd.pct} size="xs" /><span class="text-stone-400">vs Bulan 1</span></p>{/if}
						</div>
					{/if}
				{/if}
			</div>
		</div>

		<div class="border-t border-stone-100 dark:border-stone-800">
			{#key `${measure}|${b1}|${b2}`}
				{#if view === 'dekad'}
					<DataTable
						id="report-penjualan:bulanan-10hari"
						rows={dekads}
						columns={dekadCols}
						search={false}
						selectable={false}
						rowKey={(r) => r.id}
						exportName="Perbandingan {monthName(b1)} vs {monthName(b2)} per 10 Hari {location}"
						maxHeight="none"
					/>
				{:else}
					<DataTable
						id="report-penjualan:bulanan-kategori"
						rows={kats}
						columns={katCols}
						selectable={false}
						rowKey={(r) => r.id}
						initialSort={{ key: 'two', dir: -1 }}
						searchPlaceholder="Cari kategori…"
						exportName="Perbandingan {monthName(b1)} vs {monthName(b2)} per Kategori {location}"
						empty="Tidak ada penjualan di {monthName(b1)} maupun {monthName(b2)}"
						maxHeight="none"
					/>
				{/if}
			{/key}
		</div>
	{/if}
</section>
<p class="no-print mt-2 text-xs text-stone-400">
	Bulan 1 & Bulan 2 bebas dipilih; default Bulan 2 = bulan terakhir tahun terpilih, Bulan 1 = bulan yang sama setahun sebelumnya. Dibandingkan per tanggal yang sama, dirangkum per 10 hari (tgl 1–10, 11–20, 21–akhir) atau per kategori; grafik ikut pilihan Baris (per kategori: {MAX_KAT} kategori terbesar, sisanya Lainnya); angka di atas batang = ± % Bulan 2 dibanding Bulan 1.
	Nilai jual = qty × harga − diskon per baris (nota JUAL + KIRIM MP, tanpa nota batal); toko & brand sama untuk kedua bulan.
	{#if running}Bulan 2 masih berjalan: ± % & selisih hanya membandingkan tanggal yang sudah lewat dengan tanggal yang sama di Bulan 1.{/if}
</p>
