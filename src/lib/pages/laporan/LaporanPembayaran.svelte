<script lang="ts">
	/**
	 * Laporan pembayaran customer setahun, periode ke samping (data harian dari toko-report-pembayaran.ts):
	 * - Per Hari: baris = bulan, kolom = tanggal 1–31 (isi: total / saat nota / pelunasan)
	 * - Per Bulan: baris = saat nota, pelunasan, total, transaksi; kolom = Jan–Des
	 * Tahun berjalan: s.d. hari ini.
	 */
	import { api } from '#lib/util/api.ts';
	import { money, num, short } from '#lib/util/format.ts';
	import type { PaymentReport } from '#lib/server/toko-report-pembayaran.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';

	let { year, storeId, location }: { year: number; storeId: string; location: string } = $props();

	const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
	const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	type Metric = 'total' | 'nota' | 'lunas';
	const METRICS: { key: Metric; label: string }[] = [
		{ key: 'total', label: 'Total diterima' },
		{ key: 'nota', label: 'Saat nota' },
		{ key: 'lunas', label: 'Pelunasan' }
	];

	let data = $state<PaymentReport | null>(null);
	let loading = $state(false);
	let error = $state('');
	let requestNo = 0;
	let per = $state<'day' | 'month'>('day');
	let metric = $state<Metric>('total');

	$effect(() => {
		const params = new URLSearchParams({ mode: 'pembayaran', year: String(year), store: storeId });
		const current = ++requestNo;
		loading = true;
		error = '';
		api<PaymentReport>(`/api/toko/report-penjualan?${params}`)
			.then((result) => {
				if (current === requestNo) data = result;
			})
			.catch((e: unknown) => {
				if (current === requestNo) error = e instanceof Error ? e.message : 'Laporan pembayaran gagal dimuat';
			})
			.finally(() => {
				if (current === requestNo) loading = false;
			});
		return () => {
			requestNo++;
		};
	});

	/** batas data: tahun berjalan s.d. hari ini */
	const lastMonth = $derived(data?.asOf ? Number(data.asOf.slice(5, 7)) : 12);
	const lastDay = $derived(data?.asOf ? Number(data.asOf.slice(8, 10)) : 31);
	const daysIn = (m: number) => new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
	/** sel hari yang belum terjadi / tidak ada di kalender → null (kosong) */
	const dayExists = (m: number, d: number) => d <= daysIn(m) && (m + 1 < lastMonth || (m + 1 === lastMonth && d <= lastDay));

	/** nilai per bulan × tanggal: [bulan][tanggal-1] */
	const grid = $derived.by(() => {
		const g = { nota: zero(), lunas: zero(), total: zero(), n: zero() };
		for (const [d, src, , amt, n] of data?.rows ?? []) {
			const m = Number(d.slice(5, 7)) - 1;
			const day = Number(d.slice(8, 10)) - 1;
			if (m < 0 || m > 11 || day < 0 || day > 30) continue;
			if (src === 'P') g.lunas[m][day] += amt;
			else g.nota[m][day] += amt;
			g.total[m][day] += amt;
			g.n[m][day] += n;
		}
		return g;
	});
	function zero() {
		return Array.from({ length: 12 }, () => Array(31).fill(0) as number[]);
	}
	const sumRow = (arr: number[]) => arr.reduce((s, v) => s + v, 0);

	// snippet sel per kolom (didefinisikan di markup)
	const dayCells = [d0, d1, d2, d3, d4, d5, d6, d7, d8, d9, d10, d11, d12, d13, d14, d15, d16, d17, d18, d19, d20, d21, d22, d23, d24, d25, d26, d27, d28, d29, d30];
	const monthCells = [m0, m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11];

	/* ---------- per hari: baris = bulan, kolom = tanggal ---------- */
	type DayRow = { id: string; m: number; days: (number | null)[]; total: number };
	const dayRows = $derived.by<DayRow[]>(() =>
		Array.from({ length: lastMonth }, (_, m) => ({
			id: String(m),
			m,
			days: grid[metric][m].map((v, d) => (dayExists(m, d + 1) ? v : null)),
			total: sumRow(grid[metric][m])
		}))
	);
	const dayCols = $derived<Col<DayRow>[]>([
		{ key: 'bulan', label: 'Bulan', value: (r) => r.m, format: (v) => MONTHS[v], filter: false, sortable: false },
		...Array.from(
			{ length: 31 },
			(_, d): Col<DayRow> => ({ key: `d${d + 1}`, label: String(d + 1), align: 'right', value: (r) => r.days[d] ?? '', cell: dayCells[d], filter: false, sortable: false })
		),
		{ key: 'total', label: 'Total', align: 'right', value: (r) => r.total, format: money, sum: true, class: 'font-semibold', filter: false, sortable: false }
	]);

	/* ---------- per bulan: baris = ukuran, kolom = bulan ---------- */
	type MonthRow = { id: string; label: string; months: (number | null)[]; total: number; count: boolean };
	const monthRows = $derived.by<MonthRow[]>(() => {
		const row = (id: string, label: string, src: number[][], count = false): MonthRow => {
			const months = src.map((days, m) => (m < lastMonth ? sumRow(days) : null));
			return { id, label, months, total: months.reduce<number>((s, v) => s + (v ?? 0), 0), count };
		};
		return [row('nota', 'Bayar saat Nota', grid.nota), row('lunas', 'Pelunasan Hutang', grid.lunas), row('total', 'Total Diterima', grid.total), row('n', 'Jumlah Transaksi', grid.n, true)];
	});
	const monthCols = $derived<Col<MonthRow>[]>([
		{ key: 'label', label: 'Keterangan', value: (r) => r.label, filter: false, sortable: false },
		...MON.map(
			(m, i): Col<MonthRow> => ({
				key: `m${i + 1}`,
				label: i + 1 === lastMonth && data?.asOf && lastDay < daysIn(i) ? `${m} (s.d. ${lastDay})` : m,
				align: 'right',
				value: (r) => r.months[i] ?? '',
				cell: monthCells[i],
				filter: false,
				sortable: false
			})
		),
		{ key: 'total', label: 'Setahun', align: 'right', value: (r) => r.total, cell: monthTotalCell, filter: false, sortable: false, class: 'font-semibold' }
	]);

	const totals = $derived({ nota: sumRow(grid.nota.flat()), lunas: sumRow(grid.lunas.flat()), total: sumRow(grid.total.flat()) });
	const segCls = (on: boolean) => `h-8 rounded-[10px] px-3 text-sm font-medium transition ${on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`;
	const fmtDate = (iso: string) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
</script>

<!-- sel hari: angka ringkas (jt/rb), nilai lengkap saat diarahkan -->
{#snippet dayValue(r: DayRow, d: number)}
	{@const v = r.days[d]}
	{#if v != null}<span title={v ? `${d + 1} ${MONTHS[r.m]}: ${money(v)}` : undefined} class={v ? '' : 'text-stone-300 dark:text-stone-600'}>{v ? short(v) : '–'}</span>{/if}
{/snippet}
{#snippet monthValue(r: MonthRow, v: number | null)}
	{#if v != null}<span class={v ? '' : 'text-stone-300 dark:text-stone-600'}>{v ? (r.count ? num(v) : money(v)) : '–'}</span>{/if}
{/snippet}
{#snippet monthTotalCell(r: MonthRow)}{@render monthValue(r, r.total)}{/snippet}
{#snippet d0(r: DayRow)}{@render dayValue(r, 0)}{/snippet}
{#snippet d1(r: DayRow)}{@render dayValue(r, 1)}{/snippet}
{#snippet d2(r: DayRow)}{@render dayValue(r, 2)}{/snippet}
{#snippet d3(r: DayRow)}{@render dayValue(r, 3)}{/snippet}
{#snippet d4(r: DayRow)}{@render dayValue(r, 4)}{/snippet}
{#snippet d5(r: DayRow)}{@render dayValue(r, 5)}{/snippet}
{#snippet d6(r: DayRow)}{@render dayValue(r, 6)}{/snippet}
{#snippet d7(r: DayRow)}{@render dayValue(r, 7)}{/snippet}
{#snippet d8(r: DayRow)}{@render dayValue(r, 8)}{/snippet}
{#snippet d9(r: DayRow)}{@render dayValue(r, 9)}{/snippet}
{#snippet d10(r: DayRow)}{@render dayValue(r, 10)}{/snippet}
{#snippet d11(r: DayRow)}{@render dayValue(r, 11)}{/snippet}
{#snippet d12(r: DayRow)}{@render dayValue(r, 12)}{/snippet}
{#snippet d13(r: DayRow)}{@render dayValue(r, 13)}{/snippet}
{#snippet d14(r: DayRow)}{@render dayValue(r, 14)}{/snippet}
{#snippet d15(r: DayRow)}{@render dayValue(r, 15)}{/snippet}
{#snippet d16(r: DayRow)}{@render dayValue(r, 16)}{/snippet}
{#snippet d17(r: DayRow)}{@render dayValue(r, 17)}{/snippet}
{#snippet d18(r: DayRow)}{@render dayValue(r, 18)}{/snippet}
{#snippet d19(r: DayRow)}{@render dayValue(r, 19)}{/snippet}
{#snippet d20(r: DayRow)}{@render dayValue(r, 20)}{/snippet}
{#snippet d21(r: DayRow)}{@render dayValue(r, 21)}{/snippet}
{#snippet d22(r: DayRow)}{@render dayValue(r, 22)}{/snippet}
{#snippet d23(r: DayRow)}{@render dayValue(r, 23)}{/snippet}
{#snippet d24(r: DayRow)}{@render dayValue(r, 24)}{/snippet}
{#snippet d25(r: DayRow)}{@render dayValue(r, 25)}{/snippet}
{#snippet d26(r: DayRow)}{@render dayValue(r, 26)}{/snippet}
{#snippet d27(r: DayRow)}{@render dayValue(r, 27)}{/snippet}
{#snippet d28(r: DayRow)}{@render dayValue(r, 28)}{/snippet}
{#snippet d29(r: DayRow)}{@render dayValue(r, 29)}{/snippet}
{#snippet d30(r: DayRow)}{@render dayValue(r, 30)}{/snippet}
{#snippet m0(r: MonthRow)}{@render monthValue(r, r.months[0])}{/snippet}
{#snippet m1(r: MonthRow)}{@render monthValue(r, r.months[1])}{/snippet}
{#snippet m2(r: MonthRow)}{@render monthValue(r, r.months[2])}{/snippet}
{#snippet m3(r: MonthRow)}{@render monthValue(r, r.months[3])}{/snippet}
{#snippet m4(r: MonthRow)}{@render monthValue(r, r.months[4])}{/snippet}
{#snippet m5(r: MonthRow)}{@render monthValue(r, r.months[5])}{/snippet}
{#snippet m6(r: MonthRow)}{@render monthValue(r, r.months[6])}{/snippet}
{#snippet m7(r: MonthRow)}{@render monthValue(r, r.months[7])}{/snippet}
{#snippet m8(r: MonthRow)}{@render monthValue(r, r.months[8])}{/snippet}
{#snippet m9(r: MonthRow)}{@render monthValue(r, r.months[9])}{/snippet}
{#snippet m10(r: MonthRow)}{@render monthValue(r, r.months[10])}{/snippet}
{#snippet m11(r: MonthRow)}{@render monthValue(r, r.months[11])}{/snippet}

<section class="card overflow-clip">
	<div class="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div>
			<h2 class="font-semibold">Laporan Pembayaran Customer</h2>
			<p class="text-xs text-stone-500">{location} · Tahun {year}{data?.asOf ? ` s.d. ${fmtDate(data.asOf)}` : ''} · per {per === 'day' ? 'hari' : 'bulan'}</p>
		</div>
		<div class="no-print flex flex-wrap items-center gap-2">
			{#if per === 'day'}
				<span class="text-xs text-stone-500">Isi:</span>
				<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Isi per hari">
					{#each METRICS as m (m.key)}
						<button type="button" class={segCls(metric === m.key)} aria-pressed={metric === m.key} onclick={() => (metric = m.key)}>{m.label}</button>
					{/each}
				</div>
			{/if}
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Rangkum per">
				<button type="button" class={segCls(per === 'day')} aria-pressed={per === 'day'} onclick={() => (per = 'day')}>Per Hari</button>
				<button type="button" class={segCls(per === 'month')} aria-pressed={per === 'month'} onclick={() => (per = 'month')}>Per Bulan</button>
			</div>
		</div>
	</div>

	{#if error}
		<div class="p-4 text-sm text-rose-600">{error}</div>
	{:else if loading && !data}
		<div class="p-8 text-center text-sm text-stone-500">Memuat pembayaran…</div>
	{:else if data}
		<div class="grid grid-cols-3 gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
			<div class="min-w-0"><p class="truncate text-xs text-stone-500">Total diterima</p><p class="truncate text-lg font-semibold tabular-nums">{money(totals.total)}</p></div>
			<div class="min-w-0"><p class="truncate text-xs text-stone-500">Bayar saat nota</p><p class="truncate text-lg font-semibold tabular-nums">{money(totals.nota)}</p></div>
			<div class="min-w-0"><p class="truncate text-xs text-stone-500">Pelunasan hutang</p><p class="truncate text-lg font-semibold tabular-nums">{money(totals.lunas)}</p></div>
		</div>
		{#if per === 'day'}
			{#key metric}
				<DataTable
					id="report-penjualan:pembayaran:hari"
					rows={dayRows}
					columns={dayCols}
					search={false}
					selectable={false}
					smallText
					rowKey={(r) => r.id}
					exportName="Pembayaran Customer per Hari {location} {year}"
					empty="Tidak ada pembayaran pada tahun {year}"
					maxHeight="none"
				/>
			{/key}
		{:else}
			<DataTable
				id="report-penjualan:pembayaran:bulan"
				rows={monthRows}
				columns={monthCols}
				search={false}
				selectable={false}
				rowKey={(r) => r.id}
				rowClass={(r) => (r.id === 'total' ? 'font-semibold' : r.count ? 'text-stone-500 dark:text-stone-400' : '')}
				exportName="Pembayaran Customer per Bulan {location} {year}"
				empty="Tidak ada pembayaran pada tahun {year}"
				maxHeight="none"
			/>
		{/if}
	{/if}
</section>
<p class="no-print mt-2 text-xs text-stone-400">
	Uang masuk dari nota JUAL (selain booking & batal). Bayar saat nota = dibayar langsung / DP pada tanggal nota; pelunasan hutang = pembayaran sesudahnya (T_PAYMENT) pada
	tanggal bayarnya, termasuk untuk nota tahun sebelumnya.{#if per === 'day'} Angka per hari diringkas (jt / rb); arahkan kursor untuk nilai lengkap.{/if}
</p>
