<script lang="ts">
	import { auth } from '#lib/state/auth.svelte.ts';
	import { api } from '#lib/util/api.ts';
	import { num } from '#lib/util/format.ts';
	import { tableOf } from '#lib/util/export.ts';
	import type { Leaf } from '#lib/domain/menu.ts';
	import type { CustomerYearReport } from '#lib/server/toko-report-supplier.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';
	import Select from '#lib/components/ui/Select.svelte';
	import { lookups } from '#lib/state/lookups.svelte.ts';
	import type { PivotReport } from '#lib/server/toko-report-penjualan.ts';
	import ReportShell from './ReportShell.svelte';
	import PivotQtyPenjualan from './PivotQtyPenjualan.svelte';

	let { leaf }: { leaf: Leaf } = $props();

	const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
	const thisYear = new Date().getFullYear();

	let year = $state<number>(thisYear);
	// tanpa pilihan toko: admin melihat semua toko, pengguna yang terikat toko hanya tokonya (dijaga server)
	const storeId = $derived(auth.user?.admin ? '' : (auth.user?.storeId ?? ''));
	let report = $state<CustomerYearReport | null>(null);
	let loading = $state(false);
	let error = $state('');
	let requestNo = 0;

	$effect(() => {
		const params = new URLSearchParams({ year: String(year), store: storeId });
		const current = ++requestNo;
		loading = true;
		error = '';
		api<CustomerYearReport>(`/api/toko/report-supplier?${params}`)
			.then((result) => {
				if (current === requestNo) report = result;
			})
			.catch((e: unknown) => {
				if (current === requestNo) error = e instanceof Error ? e.message : 'Report Supplier gagal dimuat';
			})
			.finally(() => {
				if (current === requestNo) loading = false;
			});
		return () => {
			requestNo++;
		};
	});

	/* pivot qty penjualan per Supplier, Kategori & Department */
	let pivot = $state<PivotReport | null>(null);
	let pivotLoading = $state(false);
	let pivotError = $state('');
	let pivotNo = 0;
	$effect(() => {
		const params = new URLSearchParams({ mode: 'pivot', year: String(year), store: storeId });
		const current = ++pivotNo;
		pivotLoading = true;
		pivotError = '';
		api<PivotReport>(`/api/toko/report-supplier?${params}`)
			.then((result) => {
				if (current === pivotNo) pivot = result;
			})
			.catch((e: unknown) => {
				if (current === pivotNo) pivotError = e instanceof Error ? e.message : 'Pivot penjualan gagal dimuat';
			})
			.finally(() => {
				if (current === pivotNo) pivotLoading = false;
			});
		return () => {
			pivotNo++;
		};
	});

	type Row = { id: string; label: string; months: number[]; year: number };
	const years = $derived([...new Set([thisYear, year, ...(report?.years ?? [])])].sort((a, b) => b - a));
	const months = $derived(report?.months ?? Array(12).fill(0));
	const rows = $derived<Row[]>(report ? [{ id: 'customer', label: 'Jumlah Customer', months, year: report.yearTotal }] : []);
	const activeMonths = $derived(months.filter((n) => n > 0));
	const average = $derived(activeMonths.length ? Math.round(activeMonths.reduce((a, b) => a + b, 0) / activeMonths.length) : 0);
	const peak = $derived(months.reduce((best, n, i) => (n > months[best] ? i : best), 0));
	const location = $derived(storeId ? lookups.label('toko', storeId) : 'Semua Toko');

	const columns: Col<Row>[] = [
		{ key: 'label', label: 'Keterangan', value: (r) => r.label, filter: false },
		...MONTHS.map((m, i): Col<Row> => ({ key: `m${i + 1}`, label: m, align: 'right', value: (r) => r.months[i], format: num, filter: false })),
		{ key: 'year', label: 'Setahun', align: 'right', value: (r) => r.year, format: num, filter: false, class: 'font-semibold' }
	];

	function exportData() {
		return tableOf(`Jumlah Customer ${location} ${year}`, ['Keterangan', ...MONTHS, 'Setahun'], rows.map((r) => [r.label, ...r.months, r.year]));
	}
</script>

<ReportShell {leaf} subtitle="Jumlah customer per bulan · {location} · Tahun {year}" exportTable={exportData}>
	{#snippet filters()}
		<div class="lg:w-36">
			<Select id="rs-year" bind:value={year} options={years.map((y) => ({ value: y, label: String(y) }))} label="Tahun" />
		</div>
	{/snippet}

	<div class="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
		<div class="card p-4"><p class="text-xs text-stone-500">Customer Setahun</p><p class="mt-1 text-xl font-semibold tabular-nums">{num(report?.yearTotal ?? 0)}</p></div>
		<div class="card p-4"><p class="text-xs text-stone-500">Rata-rata per Bulan</p><p class="mt-1 text-xl font-semibold tabular-nums">{num(average)}</p></div>
		<div class="card col-span-2 p-4 lg:col-span-1">
			<p class="text-xs text-stone-500">Bulan Terbanyak</p>
			<p class="mt-1 text-xl font-semibold tabular-nums">{months[peak] ? `${MONTH_NAMES[peak]} · ${num(months[peak])}` : '—'}</p>
		</div>
	</div>

	{#if error}
		<div class="card p-4 text-sm text-rose-600">{error}</div>
	{:else if loading && !report}
		<div class="card p-8 text-center text-sm text-stone-500">Memuat laporan…</div>
	{:else}
		<div class="card overflow-clip">
			<DataTable id="report-supplier:customer" rows={rows} {columns} search={false} selectable={false} rowKey={(r) => r.id} exportName="Jumlah Customer {location} {year}" />
		</div>
		<p class="no-print mt-2 text-xs text-stone-400">
			Jumlah customer berbeda yang membeli (nota JUAL, tanpa nota batal) di tiap bulan. "Setahun" menghitung tiap customer sekali, jadi bukan penjumlahan 12 bulan.
		</p>
	{/if}

	<div class="mt-4">
		<PivotQtyPenjualan data={pivot} loading={pivotLoading} error={pivotError} {year} {location} id="report-supplier:pivot" dims={['supplier', 'kat', 'dept']} initial={['supplier', 'kat', 'dept']} maxHeight="70vh" />
	</div>
</ReportShell>
