<script lang="ts">
	/**
	 * Laporan fast moving: qty (atau Rp) per design per periode 2 minggu, periode ke samping, urut paling laku setahun.
	 * 10 baris per halaman. Data dari toko-report-fastmoving.ts.
	 */
	import { api } from '#lib/util/api.ts';
	import { money, num, short } from '#lib/util/format.ts';
	import type { FastMovingReport } from '#lib/server/toko-report-fastmoving.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';

	let { year, storeId, location }: { year: number; storeId: string; location: string } = $props();

	const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	/** = FAST_PERIODS di toko-report-fastmoving.ts */
	const PERIODS = 26;
	const DAY = 864e5;

	let data = $state<FastMovingReport | null>(null);
	let loading = $state(false);
	let error = $state('');
	let requestNo = 0;
	let measure = $state<'qty' | 'amt'>('qty');
	let query = $state('');

	$effect(() => {
		const params = new URLSearchParams({ mode: 'fastmoving', year: String(year), store: storeId });
		const current = ++requestNo;
		loading = true;
		error = '';
		api<FastMovingReport>(`/api/toko/report-penjualan?${params}`)
			.then((result) => {
				if (current === requestNo) data = result;
			})
			.catch((e: unknown) => {
				if (current === requestNo) error = e instanceof Error ? e.message : 'Laporan fast moving gagal dimuat';
			})
			.finally(() => {
				if (current === requestNo) loading = false;
			});
		return () => {
			requestNo++;
		};
	});

	/** periode p: 14 hari mulai 1 Jan + 14p; periode terakhir s.d. 31 Des */
	const start = $derived(Date.UTC(data?.year ?? year, 0, 1));
	const asOfTime = $derived(data?.asOf ? Date.UTC(+data.asOf.slice(0, 4), +data.asOf.slice(5, 7) - 1, +data.asOf.slice(8, 10)) : null);
	/** tahun berjalan: periode s.d. periode hari ini */
	const count = $derived(asOfTime != null ? Math.min(PERIODS, Math.floor((asOfTime - start) / DAY / 14) + 1) : PERIODS);
	const day = (t: number) => new Date(t);
	const periodLabel = (p: number) => {
		const from = start + p * 14 * DAY;
		const yearEnd = Date.UTC(day(start).getUTCFullYear(), 11, 31);
		let to = p === PERIODS - 1 ? yearEnd : from + 13 * DAY;
		const partial = asOfTime != null && asOfTime < to;
		if (partial) to = asOfTime!;
		const a = day(from);
		const b = day(to);
		const text = a.getUTCMonth() === b.getUTCMonth() ? `${a.getUTCDate()}–${b.getUTCDate()} ${MON[b.getUTCMonth()]}` : `${a.getUTCDate()} ${MON[a.getUTCMonth()]}–${b.getUTCDate()} ${MON[b.getUTCMonth()]}`;
		return partial ? `${text}*` : text;
	};

	type Status = 'Fast' | 'Mid' | 'Slow' | '-';
	type Row = { id: string; rank: number; design: string; kat: string; qty: number[]; amt: number[]; totalQty: number; totalAmt: number; terima: number; jual: number; st: number | null; status: Status };

	/** sell-through = terjual ÷ diterima toko (kumulatif); ≥ 80% Fast, ≥ 60% Mid, di bawahnya Slow; tanpa data terima → "-" */
	const statusOf = (st: number | null): Status => (st == null ? '-' : st >= 80 ? 'Fast' : st >= 60 ? 'Mid' : 'Slow');
	const STATUS_CLS: Record<Status, string> = {
		Fast: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
		Mid: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
		Slow: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
		'-': 'text-stone-400'
	};

	const rows = $derived.by<Row[]>(() => {
		if (!data) return [];
		const map = new Map<number, Row>();
		const { designs, facts } = data;
		for (let i = 0; i < facts.length; i += 4) {
			const [di, p, q, a] = [facts[i], facts[i + 1], facts[i + 2], facts[i + 3]];
			let row = map.get(di);
			if (!row) {
				const [id, design, kat, terima, jual] = designs[di] ?? ['-', '-', '-', 0, 0];
				const st = terima > 0 ? (jual / terima) * 100 : null;
				map.set(di, (row = { id, rank: 0, design, kat, qty: Array(PERIODS).fill(0), amt: Array(PERIODS).fill(0), totalQty: 0, totalAmt: 0, terima, jual, st, status: statusOf(st) }));
			}
			row.qty[p] += q;
			row.amt[p] += a;
			row.totalQty += q;
			row.totalAmt += a;
		}
		// peringkat fast moving = qty setahun terbanyak
		const list = [...map.values()].filter((r) => r.totalQty > 0).sort((a, b) => b.totalQty - a.totalQty || b.totalAmt - a.totalAmt || a.design.localeCompare(b.design));
		list.forEach((r, i) => (r.rank = i + 1));
		return list;
	});

	const fmtCell = (v: number) => (v ? (measure === 'qty' ? num(v) : short(v)) : '');
	const columns = $derived<Col<Row>[]>([
		{ key: 'rank', label: '#', align: 'right', value: (r) => r.rank, format: num, filter: false, width: 44 },
		{ key: 'design', label: 'Nama Design', value: (r) => r.design, class: 'font-medium' },
		{ key: 'kat', label: 'Kategori', value: (r) => r.kat },
		...Array.from(
			{ length: count },
			(_, p): Col<Row> => ({
				key: `p${p + 1}`,
				label: periodLabel(p),
				align: 'right',
				value: (r) => (measure === 'qty' ? r.qty[p] : r.amt[p]),
				format: fmtCell,
				sum: true,
				filter: false
			})
		),
		{ key: 'totalQty', label: 'Total Qty', align: 'right', value: (r) => r.totalQty, format: num, sum: true, class: 'font-semibold', filter: false },
		{ key: 'totalAmt', label: 'Total Rp', align: 'right', value: (r) => r.totalAmt, format: money, sum: true, filter: false },
		{ key: 'terima', label: 'Diterima', align: 'right', value: (r) => r.terima, format: num, sum: true, filter: false },
		{ key: 'jual', label: 'Terjual s.d.', align: 'right', value: (r) => r.jual, format: num, sum: true, filter: false },
		{ key: 'st', label: 'Sell-through', align: 'right', value: (r) => r.st ?? '', format: (v) => (v === '' ? '–' : `${Math.round(v)}%`), filter: false },
		{ key: 'status', label: 'Status', value: (r) => r.status, cell: statusCell, filter: 'select' }
	]);
	const segCls = (on: boolean) => `h-8 rounded-[10px] px-3 text-sm font-medium transition ${on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`;
</script>

{#snippet statusCell(r: Row)}<span class="inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold {STATUS_CLS[r.status]}">{r.status}</span>{/snippet}

<section class="card overflow-clip">
	<div class="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div>
			<h2 class="font-semibold">Fast Moving per Design · per 2 Minggu</h2>
			<p class="text-xs text-stone-500">{location} · Tahun {year} · {num(rows.length)} design terjual · urut qty setahun terbanyak</p>
		</div>
		<div class="no-print flex items-center gap-2">
			<span class="text-xs text-stone-500">Isi:</span>
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Isi fast moving">
				<button type="button" class={segCls(measure === 'qty')} aria-pressed={measure === 'qty'} onclick={() => (measure = 'qty')}>Qty</button>
				<button type="button" class={segCls(measure === 'amt')} aria-pressed={measure === 'amt'} onclick={() => (measure = 'amt')}>Rp</button>
			</div>
		</div>
	</div>

	{#if error}
		<div class="p-4 text-sm text-rose-600">{error}</div>
	{:else if loading && !data}
		<div class="p-8 text-center text-sm text-stone-500">Memuat fast moving…</div>
	{:else}
		<!-- kolom periode berubah format saat isi berubah → tabel dibuat ulang -->
		{#key `${measure}|${count}`}
			<DataTable
				id="report-penjualan:fastmoving"
				{rows}
				{columns}
				bind:query
				freeze={3}
				selectable={false}
				smallText
				rowKey={(r) => r.id}
				initialSort={{ key: 'rank', dir: 1 }}
				searchPlaceholder="Cari design atau kategori…"
				exportName="Fast Moving per Design {location} {year}"
				empty="Tidak ada penjualan pada tahun {year}"
				pageSize={10}
			/>
		{/key}
	{/if}
</section>
<p class="no-print mt-2 text-xs text-stone-400">
	Qty / nilai jual per design (nota JUAL, tanpa nota batal) per periode 2 minggu mulai 1 Januari; periode terakhir s.d. 31 Desember.
	{#if data?.asOf}* = periode berjalan, s.d. hari ini.{/if} Peringkat (#) = qty setahun terbanyak; 10 design per halaman.
	Sell-through = qty terjual ÷ qty diterima toko (nota TERIMA), keduanya kumulatif s.d. akhir {data?.asOf ? 'hari ini' : `tahun ${year}`}: 80% atau lebih = Fast,
	60%–80% = Mid, di bawah 60% = Slow; "-" bila tidak ada catatan terima.
</p>
