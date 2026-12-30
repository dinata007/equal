<script lang="ts">
	/**
	 * Perbandingan penerimaan barang & penjualan per bulan: Periode 1 vs Periode 2, masing-masing 5 bulan mulai bulan yang dipilih
	 * (default Jan–Mei tahun lalu vs tahun terpilih; Periode 2 mengikuti Periode 1 selama belum dipilih sendiri),
	 * per kategori (tab), isi Qty / Rp. Dua grafik batang (penerimaan, penjualan) + tabel. Data: toko-report-terima-jual.ts.
	 * Bulan berjalan: ± % hanya membandingkan s.d. tanggal yang sama.
	 */
	import { api } from '#lib/util/api.ts';
	import { compact, money, num, short } from '#lib/util/format.ts';
	import type { TerimaJualPeriode } from '#lib/server/toko-report-terima-jual.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';
	import { TINTS, TINT_TOTAL, tintCols } from '#lib/components/data/tints.ts';
	import Select from '#lib/components/ui/Select.svelte';
	import Delta from '#lib/components/chart/Delta.svelte';
	import { axisOf } from '#lib/components/chart/axis.ts';

	let { year, years, storeId, location }: { year: number; /** tahun yang punya data, terbaru dulu */ years: number[]; storeId: string; location: string } = $props();

	const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

	/** = PERIODE_BULAN di toko-report-terima-jual.ts */
	const N = 5;
	const IDX = [0, 1, 2, 3, 4];
	const pad2 = (n: number) => String(n).padStart(2, '0');
	const now = new Date();
	const thisMonth = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
	/** bulan YYYY-MM digeser n bulan */
	const addMonth = (ym: string, n: number) => {
		const t = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + n;
		return `${Math.floor(t / 12)}-${pad2((t % 12) + 1)}`;
	};
	const mon = (ym: string) => MON[+ym.slice(5, 7) - 1];
	const monthName = (ym: string) => `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
	/** "Jan–Mei 2025", atau "Nov 2025–Mar 2026" bila melewati tahun */
	const periodName = (from: string) => {
		const to = addMonth(from, N - 1);
		return from.slice(0, 4) === to.slice(0, 4) ? `${mon(from)}–${mon(to)} ${to.slice(0, 4)}` : `${mon(from)} ${from.slice(0, 4)}–${mon(to)} ${to.slice(0, 4)}`;
	};

	/* ---------------- pilihan periode (bulan awal) ---------------- */
	let pick1 = $state<string | null>(null);
	let pick2 = $state<string | null>(null);
	// ganti tahun di filter atas → kembali ke default
	$effect(() => {
		void year;
		pick1 = pick2 = null;
	});
	const p1 = $derived(pick1 ?? `${year - 1}-01`);
	/** selama belum dipilih sendiri: bulan yang sama setahun sesudah Periode 1 (paling akhir bulan ini) */
	const p2 = $derived.by(() => {
		const next = addMonth(p1, 12);
		return pick2 ?? (next > thisMonth ? thisMonth : next);
	});
	/** bulan awal: Januari tahun data pertama s.d. bulan ini, terbaru dulu */
	const monthOptions = $derived.by(() => {
		const first = `${Math.min(year - 1, ...years)}-01`;
		const out: { value: string; label: string }[] = [];
		for (let m = thisMonth; m >= first; m = addMonth(m, -1)) out.push({ value: m, label: monthName(m) });
		return out;
	});

	/* ---------------- data ---------------- */
	let data = $state<TerimaJualPeriode | null>(null);
	let loading = $state(false);
	let error = $state('');
	let requestNo = 0;
	$effect(() => {
		const params = new URLSearchParams({ mode: 'terima-jual', from1: p1, from2: p2, store: storeId });
		const current = ++requestNo;
		loading = true;
		error = '';
		api<TerimaJualPeriode>(`/api/toko/report-penjualan?${params}`)
			.then((result) => {
				if (current === requestNo) data = result;
			})
			.catch((e: unknown) => {
				if (current === requestNo) error = e instanceof Error ? e.message : 'Perbandingan penerimaan & penjualan gagal dimuat';
			})
			.finally(() => {
				if (current === requestNo) loading = false;
			});
		return () => {
			requestNo++;
		};
	});

	let measure = $state<'qty' | 'rp'>('qty');
	const isRp = $derived(measure === 'rp');
	const fmt = $derived(isRp ? money : num);
	const fmtShort = $derived(isRp ? short : (v: number) => `${num(v)} pcs`);

	/** periode yang tampil di data (bisa tertinggal sesaat saat pilihan berganti) */
	const from1 = $derived(data?.from1 ?? p1);
	const from2 = $derived(data?.from2 ?? p2);
	const name1 = $derived(periodName(from1));
	const name2 = $derived(periodName(from2));
	const nowMonth = $derived((data?.asOf ?? thisMonth).slice(0, 7));
	const runDay = $derived(+(data?.asOf ?? '').slice(8, 10));
	/** bulan ke-i sudah berjalan di periode itu? */
	const ada = (from: string, i: number) => addMonth(from, i) <= nowMonth;
	const berjalan = (i: number) => addMonth(from1, i) === nowMonth || addMonth(from2, i) === nowMonth;
	/** ada bulan yang belum lengkap → ± % hanya s.d. tanggal yang sama */
	const partial = $derived(IDX.some((i) => berjalan(i) || !ada(from1, i) || !ada(from2, i)));
	/** label bulan ke-i: "Jan", atau "Jan / Jun" bila bulan awal kedua periode berbeda */
	const label = (i: number) => {
		const [a, b] = [mon(addMonth(from1, i)), mon(addMonth(from2, i))];
		return a === b ? a : `${a} / ${b}`;
	};

	/* tab kategori: '' = semua, urut penerimaan + penjualan terbesar */
	let katSel = $state('');
	const cats = $derived.by(() => {
		const w = new Map<string, number>();
		for (const r of data?.rows ?? []) w.set(r[1], (w.get(r[1]) ?? 0) + r[4] + r[6]);
		return [...w].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
	});
	const kat = $derived(cats.includes(katSel) ? katSel : '');

	/** per bulan: `all` = seluruh data, `cmp` = s.d. tanggal yang sama (dasar ± %) */
	type Seri = { all: number[]; cmp: number[] };
	const zero = (): Seri => ({ all: Array(N).fill(0), cmp: Array(N).fill(0) });
	function build(per: 1 | 2, col: 4 | 6): Seri {
		const s = zero();
		for (const r of data?.rows ?? []) {
			if (r[0] !== per || (kat && r[1] !== kat)) continue;
			const v = r[isRp ? ((col + 1) as 5 | 7) : col];
			s.all[r[2]] += v;
			if (!r[3]) s.cmp[r[2]] += v;
		}
		return s;
	}
	const sum = (a: number[]) => a.reduce((t, v) => t + v, 0);
	const pct = (cur: number, prev: number) => (prev ? ((cur - prev) / Math.abs(prev)) * 100 : null);
	const PANELS = [
		{ key: 'terima', label: 'Penerimaan', col: 4, color: 'var(--viz-1)' },
		{ key: 'jual', label: 'Penjualan', col: 6, color: 'var(--viz-ink)' }
	] as const;
	const panels = $derived(
		PANELS.map((p) => {
			const one = build(1, p.col);
			const two = build(2, p.col);
			const [c1, c2] = [sum(one.cmp), sum(two.cmp)];
			return { ...p, one, two, t1: sum(one.all), t2: sum(two.all), diff: c2 - c1, pct: pct(c2, c1), ...axisOf(Math.max(...one.all, ...two.all)) };
		})
	);

	/* ---------------- grafik ---------------- */
	let w = $state(480);
	const H = 220;
	const pad = { l: 46, r: 8, t: 12, b: 26 };
	const ih = H - pad.t - pad.b;
	const slot = $derived(Math.max(10, w - pad.l - pad.r) / N);
	const bw = $derived(Math.max(2, Math.min(40, (slot - 12) / 2)));
	const yOf = (v: number, top: number) => pad.t + ih - (Math.max(0, v) / top) * ih;
	/** batang dengan sudut atas membulat, menempel di sumbu */
	function bar(x: number, v: number, top: number) {
		const b = pad.t + ih;
		const h = b - yOf(v, top);
		if (h <= 0) return '';
		const r = Math.min(4, h, bw / 2);
		return `M${x},${b}V${b - h + r}Q${x},${b - h} ${x + r},${b - h}H${x + bw - r}Q${x + bw},${b - h} ${x + bw},${b - h + r}V${b}Z`;
	}
	let hover = $state<{ p: string; m: number } | null>(null);

	/* ---------------- tabel ---------------- */
	const fmtPct = (v: number | null) => (v == null ? '' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v)).toLocaleString('id-ID')}%`);
	/** ± %: "baru" bila Periode 1 kosong tapi Periode 2 ada */
	const pctText = (cur: number, prev: number) => (prev ? fmtPct(pct(cur, prev)) : cur ? 'baru' : '');
	const rasio = (jual: number, terima: number) => (terima > 0 ? `${Math.round((jual / terima) * 100).toLocaleString('id-ID')}%` : jual > 0 ? '—' : '');
	type TRow = { id: string; label: string; m: (number | string)[]; total: number | string };
	const tableRows = $derived.by<TRow[]>(() => {
		const upTo = (from: string, a: (number | string)[]) => a.map((v, i) => (ada(from, i) ? v : ''));
		const [t, j] = panels;
		return [
			...panels.flatMap((p): TRow[] => [
				{ id: `${p.key}1`, label: `${p.label} ${name1}`, m: upTo(from1, p.one.all), total: p.t1 },
				{ id: `${p.key}2`, label: `${p.label} ${name2}`, m: upTo(from2, p.two.all), total: p.t2 },
				{ id: `${p.key}%`, label: `± % ${p.label}`, m: p.two.cmp.map((v, i) => (ada(from1, i) && ada(from2, i) ? pctText(v, p.one.cmp[i]) : '')), total: pctText(sum(p.two.cmp), sum(p.one.cmp)) }
			]),
			// persen jual ÷ terima hanya untuk qty: nilai Rp keduanya memakai harga berbeda (harga jual vs harga beli)
			...(isRp
				? []
				: [
						{ id: 'rasio1%', label: `% Jual dari penerimaan ${name1}`, m: upTo(from1, j.one.all.map((v, i) => rasio(v, t.one.all[i]))), total: rasio(j.t1, t.t1) },
						{ id: 'rasio2%', label: `% Jual dari penerimaan ${name2}`, m: upTo(from2, j.two.all.map((v, i) => rasio(v, t.two.all[i]))), total: rasio(j.t2, t.t2) }
					])
		];
	});
	const cellFmt = (v: number | string) => (typeof v === 'string' ? v : v ? fmt(v) : '–');
	const cols = $derived(tintCols<TRow>([
		{ key: 'label', label: isRp ? 'Rp' : 'Qty', value: (r) => r.label, sortable: false, filter: false, class: 'font-medium' },
		...IDX.map((i): Col<TRow> => ({ key: `m${i + 1}`, label: label(i), align: 'right', value: (r) => r.m[i], format: cellFmt, sortable: false, filter: false })),
		{ key: 'total', label: `Total ${N} Bulan`, align: 'right', value: (r) => r.total, format: cellFmt, sortable: false, filter: false, class: 'font-semibold' }
	], (k) => (k === 'total' ? TINT_TOTAL : /^m\d+$/.test(k) ? TINTS[+k.slice(1) - 1] : undefined)));
	const segCls = (on: boolean) => `h-8 rounded-[10px] px-3 text-sm font-medium transition ${on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`;
</script>

<section class="card overflow-clip">
	<div class="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div>
			<h2 class="font-semibold">Perbandingan Penerimaan & Penjualan per {N} Bulan{kat ? ` · ${kat}` : ''}</h2>
			<p class="text-xs text-stone-500">{location} · Periode 1 {periodName(p1)} vs Periode 2 {periodName(p2)} · {isRp ? 'nilai (Rp)' : 'qty (pcs)'}</p>
		</div>
		<div class="no-print flex items-center gap-2">
			<span class="text-xs text-stone-500">Isi:</span>
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Isi perbandingan penerimaan & penjualan">
				<button type="button" class={segCls(!isRp)} aria-pressed={!isRp} onclick={() => (measure = 'qty')}>Qty</button>
				<button type="button" class={segCls(isRp)} aria-pressed={isRp} onclick={() => (measure = 'rp')}>Rp</button>
			</div>
		</div>
	</div>

	<div class="no-print flex flex-wrap items-start gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div class="w-48">
			<Select id="ptj-periode1" value={p1} options={monthOptions} label="Periode 1 (bulan awal)" compact onchange={(v) => (pick1 = String(v))} />
			<p class="mt-1 text-[11px] text-stone-400">{periodName(p1)}</p>
		</div>
		<div class="w-48">
			<Select id="ptj-periode2" value={p2} options={monthOptions} label="Periode 2 (bulan awal)" compact onchange={(v) => (pick2 = String(v))} />
			<p class="mt-1 text-[11px] text-stone-400">{periodName(p2)}</p>
		</div>
		{#if pick1 != null || pick2 != null}
			<button type="button" class="btn btn-ghost btn-sm" onclick={() => (pick1 = pick2 = null)}>Kembalikan default</button>
		{/if}
		{#if loading && data}<span class="text-xs text-stone-400">Memperbarui…</span>{/if}
	</div>

	{#if error}
		<div class="p-4 text-sm text-rose-600">{error}</div>
	{:else if !data}
		<div class="p-8 text-center text-sm text-stone-500">Memuat perbandingan penerimaan & penjualan…</div>
	{:else}
		<div class="p-3">
			{#if cats.length > 1}
				<div class="scroll-tabs -mx-1 mb-3 flex gap-1 overflow-x-auto px-1" role="tablist" aria-label="Kategori">
					{#each ['', ...cats] as k (k)}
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

			<!-- ikut lebar kartu: muat dua grafik (≥ 340px per grafik, laptop) → berdampingan; sempit (HP) → atas-bawah -->
			<div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))] gap-x-6 gap-y-5">
				{#each panels as p (p.key)}
					<div class="min-w-0">
						<div class="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-500">
							<h3 class="text-sm font-medium text-stone-800 dark:text-stone-200">{p.label}</h3>
							<span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-muted)"></span>{name1} <b class="font-semibold text-stone-700 dark:text-stone-200">{fmtShort(p.t1)}</b></span>
							<span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-[3px]" style="background:{p.color}"></span>{name2} <b class="font-semibold text-stone-700 dark:text-stone-200">{fmtShort(p.t2)}</b></span>
							{#if p.pct != null}<span class="inline-flex items-center gap-1"><Delta value={p.pct} /> ({p.diff > 0 ? '+' : p.diff < 0 ? '−' : ''}{fmtShort(Math.abs(p.diff))})</span>{/if}
						</div>
						<div class="relative w-full min-w-0" bind:clientWidth={w}>
							<svg width={w} height={H} class="block" role="img" aria-label="{p.label} per bulan, {name1} vs {name2}{kat ? `, kategori ${kat}` : ''}" onpointerleave={() => (hover = null)}>
								{#each p.ticks as t (t)}
									<line x1={pad.l} x2={w - pad.r} y1={yOf(t, p.top)} y2={yOf(t, p.top)} stroke="var(--viz-grid)" />
									<text x={pad.l - 8} y={yOf(t, p.top)} dy="0.32em" text-anchor="end" class="fill-stone-400 text-[10px] tabular-nums">{compact(t)}</text>
								{/each}
								{#each IDX as i (i)}
									{@const x0 = pad.l + slot * i + (slot - bw * 2 - 2) / 2}
									<!-- area sentuh selebar slot bulan -->
									<rect x={pad.l + slot * i} y={pad.t} width={slot} height={ih} fill={hover?.p === p.key && hover.m === i ? 'var(--viz-grid)' : 'transparent'} opacity="0.5" role="presentation" onpointerenter={() => (hover = { p: p.key, m: i })} />
									<path d={bar(x0, p.one.all[i], p.top)} fill="var(--viz-muted)" class="pointer-events-none" />
									<path d={bar(x0 + bw + 2, p.two.all[i], p.top)} fill={p.color} class="pointer-events-none" />
									<text x={pad.l + slot * (i + 0.5)} y={H - 8} text-anchor="middle" class="fill-stone-400 text-[10px]">{label(i)}</text>
								{/each}
							</svg>
							{#if hover?.p === p.key}
								{@const m = hover.m}
								<div class="pointer-events-none absolute top-0 z-10 w-48 -translate-x-1/2 rounded-xl border border-stone-200 bg-white/95 px-3 py-2.5 text-xs shadow-lg backdrop-blur dark:border-stone-700 dark:bg-stone-900/95" style="left:{Math.min(Math.max(pad.l + slot * (m + 0.5), 96), Math.max(96, w - 96))}px">
									<p class="mb-1.5 text-stone-500">{p.label} · {label(m)}</p>
									{#each [{ from: from1, v: p.one.all[m], c: 'var(--viz-muted)' }, { from: from2, v: p.two.all[m], c: p.color }] as r, ri (ri)}
										<p class="flex items-center gap-2"><span class="size-2.5 rounded-[3px]" style="background:{r.c}"></span><span class="flex-1 text-stone-500">{monthName(addMonth(r.from, m))}</span><b class="tabular-nums">{ada(r.from, m) ? fmtShort(r.v) : 'belum'}</b></p>
									{/each}
									{#if ada(from1, m) && ada(from2, m) && p.one.cmp[m]}
										<p class="mt-1.5 flex items-center justify-between border-t border-stone-100 pt-1.5 dark:border-stone-800"><span class="text-stone-500">{berjalan(m) ? `s.d. tgl ${runDay}` : 'Naik / turun'}</span><Delta value={pct(p.two.cmp[m], p.one.cmp[m])} size="xs" /></p>
									{/if}
								</div>
							{/if}
						</div>
					</div>
				{/each}
			</div>
		</div>

		<div class="border-t border-stone-100 dark:border-stone-800">
			{#key `${measure}|${kat}|${from1}|${from2}`}
				<DataTable
					id="report-penjualan:terima-jual-periode"
					rows={tableRows}
					columns={cols}
					search={false}
					selectable={false}
					freeze={1}
					rowKey={(r) => r.id}
					exportName="Perbandingan Penerimaan Penjualan {isRp ? 'Rp ' : ''}{kat ? kat + ' ' : ''}{name1} vs {name2} {location}"
					maxHeight="none"
					rowClass={(r) => (r.id.endsWith('%') ? 'text-stone-500' : '')}
				/>
			{/key}
		</div>
	{/if}
</section>
<p class="no-print mt-2 text-xs text-stone-400">
	Penerimaan = barang masuk toko (nota TERIMA), Rp = qty × harga beli. Penjualan = nota JUAL + KIRIM MP termasuk booking, tanpa nota batal, Rp = qty × harga jual − diskon (sama dengan pivot di atas). Retur tidak dikurangkan. ± % = Periode 2 dibanding Periode 1, bulan pertama dengan bulan pertama dan seterusnya.
	Tiap periode = {N} bulan mulai bulan awal yang dipilih.{#if partial} Ada bulan yang belum selesai: ± % & selisih hanya menghitung tanggal yang sudah terjadi di kedua periode{runDay && IDX.some(berjalan) ? ` (bulan berjalan s.d. tgl ${runDay})` : ''}.{/if}
</p>
