<script lang="ts">
	/**
	 * Report Penjualan (Toko), Januari–Desember: pivot qty / nilai (Rp) penjualan per Kategori / Department / Nama Design /
	 * Supplier / Customer / SPG, pivot laba kotor per Kategori, harga jual rata-rata per pcs per Kategori,
	 * perbandingan qty & Rp per kategori vs tahun lalu, perbandingan 4 bulan menjelang Idul Fitri vs tahun lalu, penjualan per SPG/sales per kategori,
	 * pembayaran customer per hari / per bulan, dan fast moving per design per bulan (tgl 1–15 & 16–akhir bulan).
	 * Di atas Analisa Otomatis: perbandingan penerimaan & penjualan dua periode 5 bulan, bulan awal bebas dipilih.
	 * Paling bawah: Analisa Otomatis (analisa, permasalahan, solusi, catatan) dari semua data di atas.
	 * Data diambil sekali di halaman ini lalu dibagikan ke kartu-kartunya.
	 */
	import { auth } from '#lib/state/auth.svelte.ts';
	import { api } from '#lib/util/api.ts';
	import type { Leaf } from '#lib/domain/menu.ts';
	import type { PivotReport } from '#lib/server/toko-report-penjualan.ts';
	import type { PaymentReport } from '#lib/server/toko-report-pembayaran.ts';
	import type { FastMovingReport } from '#lib/server/toko-report-fastmoving.ts';
	import type { LebaranReport } from '#lib/server/toko-report-lebaran.ts';
	import Select from '#lib/components/ui/Select.svelte';
	import { lookups } from '#lib/state/lookups.svelte.ts';
	import ReportShell from './ReportShell.svelte';
	import PivotQtyPenjualan from './PivotQtyPenjualan.svelte';
	import PerbandinganTahunLalu from './PerbandinganTahunLalu.svelte';
	import PerbandinganTerimaJual from './PerbandinganTerimaJual.svelte';
	import PerbandinganLebaran from './PerbandinganLebaran.svelte';
	import PerbandinganBulanan from './PerbandinganBulanan.svelte';
	import LaporanPembayaran from './LaporanPembayaran.svelte';
	import FastMoving from './FastMoving.svelte';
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

	/** muat satu mode API report-penjualan (pembayaran / fast moving) mengikuti tahun & toko; hasil dibagikan ke kartu */
	function loader<T>(mode: string, failText: string) {
		const s = $state<{ data: T | null; loading: boolean; error: string }>({ data: null, loading: false, error: '' });
		let no = 0;
		$effect(() => {
			const params = new URLSearchParams({ mode, year: String(year), store: storeId });
			const current = ++no;
			s.loading = true;
			s.error = '';
			api<T>(`/api/toko/report-penjualan?${params}`)
				.then((result) => {
					if (current === no) s.data = result;
				})
				.catch((e: unknown) => {
					if (current === no) s.error = e instanceof Error ? e.message : failText;
				})
				.finally(() => {
					if (current === no) s.loading = false;
				});
			return () => {
				no++;
			};
		});
		return s;
	}
	const pay = loader<PaymentReport>('pembayaran', 'Laporan pembayaran gagal dimuat');
	const fast = loader<FastMovingReport>('fastmoving', 'Laporan fast moving gagal dimuat');
	/** data kartu Perbandingan Menjelang Idul Fitri (dimuat kartunya sendiri karena tanggal hari raya bisa diubah di sana) */
	let lebaran = $state<LebaranReport | null>(null);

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
		<LaporanPembayaran data={pay.data} loading={pay.loading} error={pay.error} {year} {location} />
	</div>

	<div class="mt-6">
		<FastMoving data={fast.data} loading={fast.loading} error={fast.error} {year} {location} />
	</div>

	<div class="mt-6">
		<PerbandinganLebaran {year} {storeId} {location} bind:report={lebaran} />
	</div>

	<div class="mt-6">
		<PerbandinganBulanan {year} {storeId} {location} />
	</div>

	<div class="mt-6">
		<PerbandinganTerimaJual {year} {years} {storeId} {location} />
	</div>

	<div class="mt-6">
		<AnalisaOtomatis scope="penjualan" pivot={data} pay={pay.data} fast={fast.data} {lebaran} loading={loading || pay.loading || fast.loading} {location} />
	</div>
</ReportShell>
