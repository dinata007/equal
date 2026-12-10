<script lang="ts">
	/** Report Supplier (Toko): pivot qty penjualan per Supplier, Kategori & Department, Januari–Desember; paling bawah analisa otomatis. */
	import { auth } from '#lib/state/auth.svelte.ts';
	import { api } from '#lib/util/api.ts';
	import type { Leaf } from '#lib/domain/menu.ts';
	import Select from '#lib/components/ui/Select.svelte';
	import { lookups } from '#lib/state/lookups.svelte.ts';
	import type { PivotReport } from '#lib/server/toko-report-penjualan.ts';
	import ReportShell from './ReportShell.svelte';
	import PivotQtyPenjualan from './PivotQtyPenjualan.svelte';
	import AnalisaOtomatis from './AnalisaOtomatis.svelte';

	let { leaf }: { leaf: Leaf } = $props();

	const thisYear = new Date().getFullYear();
	let year = $state<number>(thisYear);
	// tanpa pilihan toko: admin melihat semua toko, pengguna yang terikat toko hanya tokonya (dijaga server)
	const storeId = $derived(auth.user?.admin ? '' : (auth.user?.storeId ?? ''));
	const location = $derived(storeId ? lookups.label('toko', storeId) : 'Semua Toko');

	let data = $state<PivotReport | null>(null);
	let loading = $state(false);
	let error = $state('');
	let requestNo = 0;
	let pivot = $state<PivotQtyPenjualan>();

	$effect(() => {
		const params = new URLSearchParams({ year: String(year), store: storeId });
		const current = ++requestNo;
		loading = true;
		error = '';
		api<PivotReport>(`/api/toko/report-supplier?${params}`)
			.then((result) => {
				if (current === requestNo) data = result;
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

	const years = $derived([...new Set([thisYear, year, ...(data?.years ?? [])])].sort((a, b) => b - a));
</script>

<ReportShell {leaf} subtitle="Qty penjualan per supplier, kategori & department · {location} · Tahun {year}" exportTable={() => pivot!.exportTable()}>
	{#snippet filters()}
		<div class="lg:w-36">
			<Select id="rs-year" bind:value={year} options={years.map((y) => ({ value: y, label: String(y) }))} label="Tahun" />
		</div>
	{/snippet}

	<PivotQtyPenjualan bind:this={pivot} {data} {loading} {error} {year} {location} id="report-supplier:pivot" dims={['supplier', 'kat', 'dept']} initial={['supplier', 'kat', 'dept']} />

	<div class="mt-6">
		<AnalisaOtomatis scope="supplier" pivot={data} {loading} {location} />
	</div>
</ReportShell>
