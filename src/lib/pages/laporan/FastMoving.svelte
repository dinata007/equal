<script lang="ts">
	/**
	 * Laporan fast moving per bulan: pilih bulan di atas tabel; qty (atau Rp) per design di tgl 1–15 & 16–akhir bulan itu,
	 * urut sell-through terbesar. 10 baris per halaman. Data dari toko-report-fastmoving.ts (periode setengah bulan setahun).
	 */
	import { money, num, short } from '#lib/util/format.ts';
	import type { FastMovingReport } from '#lib/server/toko-report-fastmoving.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';

	let { data, loading, error, year, location }: { data: FastMovingReport | null; loading: boolean; error: string; year: number; location: string } = $props();

	const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

	let measure = $state<'qty' | 'amt'>('qty');
	let query = $state('');

	const y = $derived(data?.year ?? year);
	/** tahun berjalan: bulan terakhir yang boleh dipilih = bulan hari ini */
	const asOf = $derived(data?.asOf ?? null);
	const maxMonth = $derived(asOf ? +asOf.slice(5, 7) : 12);
	/** bulan terpilih (1–12); belum dipilih / melewati bulan berjalan → bulan terakhir */
	let monthSel = $state<number | null>(null);
	const month = $derived(monthSel != null && monthSel <= maxMonth ? monthSel : maxMonth);
	const lastDay = $derived(new Date(Date.UTC(y, month, 0)).getUTCDate());
	/** dua periode setengah bulan di bulan terpilih: indeks periode server = (bulan − 1) × 2 + 0/1 */
	const halves = $derived.by(() => {
		const today = asOf && +asOf.slice(5, 7) === month ? +asOf.slice(8, 10) : null;
		return [
			{ p: (month - 1) * 2, from: 1, to: 15 },
			{ p: (month - 1) * 2 + 1, from: 16, to: lastDay }
		]
			.filter((h) => today == null || h.from <= today)
			.map((h) => {
				const partial = today != null && today < h.to;
				return { p: h.p, label: `${h.from}–${partial ? today : h.to} ${MON[month - 1]}${partial ? '*' : ''}` };
			});
	});

	type Status = 'Fast' | 'Mid' | 'Slow' | '-';
	type Row = { id: string; rank: number; design: string; kat: string; qty: [number, number]; amt: [number, number]; totalQty: number; totalAmt: number; terima: number; jual: number; st: number | null; status: Status };

	/** sell-through = terjual ÷ diterima toko (kumulatif); ≥ 80% Fast, ≥ 60% Mid, di bawahnya Slow; tanpa data terima → "-" */
	const statusOf = (st: number | null): Status => (st == null ? '-' : st >= 80 ? 'Fast' : st >= 60 ? 'Mid' : 'Slow');
	const STATUS_CLS: Record<Status, string> = {
		Fast: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
		Mid: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
		Slow: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
		'-': 'text-stone-400'
	};

	/** diterima & terjual kumulatif s.d. akhir bulan terpilih, per indeks design */
	const stUpTo = $derived.by(() => {
		const m = new Map<number, [number, number]>();
		const st = data?.stMonths;
		if (!st) return null;
		for (let i = 0; i < st.length; i += 4) {
			if (st[i + 1] > month) continue;
			const t = m.get(st[i]) ?? [0, 0];
			t[0] += st[i + 2];
			t[1] += st[i + 3];
			m.set(st[i], t);
		}
		return m;
	});

	const rows = $derived.by<Row[]>(() => {
		if (!data) return [];
		const map = new Map<number, Row>();
		const { designs, facts } = data;
		const p0 = (month - 1) * 2;
		for (let i = 0; i < facts.length; i += 4) {
			const [di, p, q, a] = [facts[i], facts[i + 1], facts[i + 2], facts[i + 3]];
			if (p !== p0 && p !== p0 + 1) continue;
			let row = map.get(di);
			if (!row) {
				const [id, design, kat, terimaY, jualY] = designs[di] ?? ['-', '-', '-', 0, 0];
				const [terima, jual] = stUpTo ? (stUpTo.get(di) ?? [0, 0]) : [terimaY, jualY];
				const st = terima > 0 ? (jual / terima) * 100 : null;
				map.set(di, (row = { id, rank: 0, design, kat, qty: [0, 0], amt: [0, 0], totalQty: 0, totalAmt: 0, terima, jual, st, status: statusOf(st) }));
			}
			row.qty[p - p0] += q;
			row.amt[p - p0] += a;
			row.totalQty += q;
			row.totalAmt += a;
		}
		// peringkat = sell-through terbesar (tanpa data terima di akhir), lalu qty sebulan terbanyak
		const list = [...map.values()].filter((r) => r.totalQty > 0).sort((a, b) => (b.st ?? -1) - (a.st ?? -1) || b.totalQty - a.totalQty || b.totalAmt - a.totalAmt || a.design.localeCompare(b.design));
		list.forEach((r, i) => (r.rank = i + 1));
		return list;
	});

	const fmtCell = (v: number) => (v ? (measure === 'qty' ? num(v) : short(v)) : '');
	const columns = $derived<Col<Row>[]>([
		{ key: 'rank', label: '#', align: 'right', value: (r) => r.rank, format: num, filter: false, width: 44 },
		{ key: 'design', label: 'Nama Design', value: (r) => r.design, class: 'font-medium' },
		{ key: 'kat', label: 'Kategori', value: (r) => r.kat },
		...halves.map(
			(h, i): Col<Row> => ({
				key: `h${i + 1}`,
				label: h.label,
				align: 'right',
				value: (r) => (measure === 'qty' ? r.qty[i] : r.amt[i]),
				format: fmtCell,
				sum: true,
				filter: false
			})
		),
		{ key: 'totalQty', label: 'Total Qty', align: 'right', value: (r) => r.totalQty, format: num, sum: true, class: 'font-semibold', filter: false },
		{ key: 'totalAmt', label: 'Total Rp', align: 'right', value: (r) => r.totalAmt, format: money, sum: true, filter: false },
		{ key: 'terima', label: 'Diterima s.d.', align: 'right', value: (r) => r.terima, format: num, sum: true, filter: false },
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
			<h2 class="font-semibold">Fast Moving per Design · {MONTH_NAMES[month - 1]} {y}</h2>
			<p class="text-xs text-stone-500">{location} · {num(rows.length)} design terjual · urut sell-through terbesar</p>
		</div>
		<div class="no-print flex items-center gap-2">
			<span class="text-xs text-stone-500">Isi:</span>
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Isi fast moving">
				<button type="button" class={segCls(measure === 'qty')} aria-pressed={measure === 'qty'} onclick={() => (measure = 'qty')}>Qty</button>
				<button type="button" class={segCls(measure === 'amt')} aria-pressed={measure === 'amt'} onclick={() => (measure = 'amt')}>Rp</button>
			</div>
		</div>
	</div>
	<!-- pilihan bulan -->
	<div class="no-print scroll-tabs flex gap-1 overflow-x-auto border-b border-stone-100 px-3 py-2 dark:border-stone-800" role="tablist" aria-label="Bulan fast moving">
		{#each MON as m, i (m)}
			<button
				type="button"
				role="tab"
				aria-selected={month === i + 1}
				disabled={i + 1 > maxMonth}
				title={i + 1 > maxMonth ? 'Belum berjalan' : `${MONTH_NAMES[i]} ${y}`}
				class="shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-40 {month === i + 1 ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900' : 'bg-stone-100 text-stone-600 hover:text-stone-900 dark:bg-stone-800 dark:text-stone-300 dark:hover:text-stone-100'}"
				onclick={() => (monthSel = i + 1)}>{m}</button
			>
		{/each}
	</div>

	{#if error}
		<div class="p-4 text-sm text-rose-600">{error}</div>
	{:else if loading && !data}
		<div class="p-8 text-center text-sm text-stone-500">Memuat fast moving…</div>
	{:else}
		<!-- kolom periode berubah format saat isi berubah → tabel dibuat ulang -->
		{#key `${measure}|${month}|${halves.length}`}
			<DataTable
				id="report-penjualan:fastmoving-bulan"
				{rows}
				{columns}
				bind:query
				freeze={3}
				selectable={false}
				smallText
				rowKey={(r) => r.id}
				initialSort={{ key: 'rank', dir: 1 }}
				searchPlaceholder="Cari design atau kategori…"
				exportName="Fast Moving per Design {location} {MONTH_NAMES[month - 1]} {y}"
				empty="Tidak ada penjualan pada {MONTH_NAMES[month - 1]} {y}"
				pageSize={10}
			/>
		{/key}
	{/if}
</section>
<p class="no-print mt-2 text-xs text-stone-400">
	Qty / nilai jual per design (nota JUAL, tanpa nota batal) pada bulan terpilih, dibagi tgl 1–15 dan 16–akhir bulan.
	{#if asOf}* = periode berjalan, s.d. hari ini.{/if} Peringkat (#) = sell-through terbesar (sama besar → qty sebulan terbanyak; tanpa catatan terima di akhir); 10 design per halaman.
	Sell-through = qty terjual ÷ qty diterima toko (nota TERIMA), keduanya kumulatif s.d. akhir bulan terpilih (bulan berjalan: s.d. hari ini): 80% atau lebih = Fast,
	60%–80% = Mid, di bawah 60% = Slow; "-" bila tidak ada catatan terima.
</p>
