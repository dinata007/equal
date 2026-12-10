<script lang="ts">
	/**
	 * Report Penjualan (Toko), Januari–Desember: pivot qty / nilai (Rp) penjualan per Kategori / Department / Nama Design /
	 * Supplier / Customer / SPG, pivot laba kotor per Kategori, harga jual rata-rata per pcs per Kategori,
	 * perbandingan qty & Rp per kategori vs tahun lalu, penjualan per SPG/sales per kategori,
	 * pembayaran customer per hari / per bulan, dan fast moving per design per 2 minggu.
	 */
	import { auth } from '#lib/state/auth.svelte.ts';
	import { api } from '#lib/util/api.ts';
	import type { Leaf } from '#lib/domain/menu.ts';
	import type { PivotReport } from '#lib/server/toko-report-penjualan.ts';
	import Select from '#lib/components/ui/Select.svelte';
	import { lookups } from '#lib/state/lookups.svelte.ts';
	import ReportShell from './ReportShell.svelte';
	import PivotQtyPenjualan from './PivotQtyPenjualan.svelte';
	import PerbandinganTahunLalu from './PerbandinganTahunLalu.svelte';
	import LaporanPembayaran from './LaporanPembayaran.svelte';
	import FastMoving from './FastMoving.svelte';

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
		api<PivotReport>(`/api/toko/report-penjualan?${params}`)
			.then((result) => {
				if (current === requestNo) data = result;
			})
			.catch((e: unknown) => {
				if (current === requestNo) error = e instanceof Error ? e.message : 'Report Penjualan gagal dimuat';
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

<ReportShell {leaf} subtitle="Penjualan per bulan · {location} · Tahun {year}" exportTable={() => pivot!.exportTable()}>
	{#snippet filters()}
		<div class="lg:w-36">
			<Select id="rp-year" bind:value={year} options={years.map((y) => ({ value: y, label: String(y) }))} label="Tahun" />
		</div>
	{/snippet}

	<PivotQtyPenjualan bind:this={pivot} {data} {loading} {error} {year} {location} id="report-penjualan:pivot" measures={['qty', 'amt']} />

	<div class="mt-6">
		<PivotQtyPenjualan {data} {loading} {error} {year} {location} id="report-penjualan:laba" dims={['kat']} initial={['kat']} measures={['laba']} />
	</div>

	<div class="mt-6">
		<PivotQtyPenjualan {data} {loading} {error} {year} {location} id="report-penjualan:rata" dims={['kat']} initial={['kat']} measures={['avg']} />
	</div>

	<div class="mt-6">
		<PerbandinganTahunLalu {data} {loading} {error} {location} />
	</div>

	<div class="mt-6">
		<PivotQtyPenjualan {data} {loading} {error} {year} {location} id="report-penjualan:spg" dims={['spg', 'kat']} initial={['spg', 'kat']} measures={['qty', 'amt']} />
	</div>

	<div class="mt-6">
		<LaporanPembayaran {year} {storeId} {location} />
	</div>

	<div class="mt-6">
		<FastMoving {year} {storeId} {location} />
	</div>
</ReportShell>
