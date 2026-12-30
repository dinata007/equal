<script lang="ts">
	/**
	 * Report Customer (Toko): kartu ringkasan & tabel jumlah customer per bulan (setahun, rata-rata per bulan, bulan terbanyak),
	 * peta penjualan Indonesia (provinsi → kota → customer), penjualan per provinsi → kota → kategori (ikut provinsi yang diklik di peta), analisa penjualan per Customer / Kota / Propinsi / Kategori / Department / Bahan / Warna / Size (10 per halaman), Januari–Desember, isi Qty atau Rp; grafik pertumbuhan customer per bulan; paling bawah analisa otomatis (analisa, permasalahan, solusi, catatan).
	 */
	import { auth } from '#lib/state/auth.svelte.ts';
	import { api } from '#lib/util/api.ts';
	import type { Leaf } from '#lib/domain/menu.ts';
	import type { PivotReport } from '#lib/server/toko-report-penjualan.ts';
	import type { CustomerYearReport } from '#lib/server/toko-report-supplier.ts';
	import { num } from '#lib/util/format.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';
	import Select from '#lib/components/ui/Select.svelte';
	import { lookups } from '#lib/state/lookups.svelte.ts';
	import ReportShell from './ReportShell.svelte';
	import PivotQtyPenjualan from './PivotQtyPenjualan.svelte';
	import PertumbuhanCustomer from './PertumbuhanCustomer.svelte';
	import PenjualanPerKota from './PenjualanPerKota.svelte';
	import PetaPenjualan from './PetaPenjualan.svelte';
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
	/** provinsi terpilih di peta & kartu Penjualan per Provinsi */
	let prov = $state('');

	$effect(() => {
		const params = new URLSearchParams({ year: String(year), store: storeId });
		const current = ++requestNo;
		loading = true;
		error = '';
		api<PivotReport>(`/api/toko/report-customer?${params}`)
			.then((result) => {
				if (current === requestNo) data = result;
			})
			.catch((e: unknown) => {
				if (current === requestNo) error = e instanceof Error ? e.message : 'Report Customer gagal dimuat';
			})
			.finally(() => {
				if (current === requestNo) loading = false;
			});
		return () => {
			requestNo++;
		};
	});

	const years = $derived([...new Set([thisYear, year, ...(data?.years ?? [])])].sort((a, b) => b - a));

	/* kartu & tabel jumlah customer berbeda yang membeli (pindahan dari Report Supplier, perhitungan sama) */
	const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
	let jumlah = $state<CustomerYearReport | null>(null);
	let jumlahLoading = $state(false);
	let jumlahError = $state('');
	let jumlahNo = 0;
	$effect(() => {
		const params = new URLSearchParams({ mode: 'jumlah', year: String(year), store: storeId });
		const current = ++jumlahNo;
		jumlahLoading = true;
		jumlahError = '';
		api<CustomerYearReport>(`/api/toko/report-customer?${params}`)
			.then((result) => {
				if (current === jumlahNo) jumlah = result;
			})
			.catch((e: unknown) => {
				if (current === jumlahNo) jumlahError = e instanceof Error ? e.message : 'Jumlah customer gagal dimuat';
			})
			.finally(() => {
				if (current === jumlahNo) jumlahLoading = false;
			});
		return () => {
			jumlahNo++;
		};
	});
	const months = $derived(jumlah?.months ?? Array(12).fill(0));
	const activeMonths = $derived(months.filter((n) => n > 0));
	const average = $derived(activeMonths.length ? Math.round(activeMonths.reduce((a, b) => a + b, 0) / activeMonths.length) : 0);
	const peak = $derived(months.reduce((best, n, i) => (n > months[best] ? i : best), 0));

	type JumlahRow = { id: string; label: string; months: number[]; year: number };
	const jumlahRows = $derived<JumlahRow[]>(jumlah ? [{ id: 'customer', label: 'Jumlah Customer', months, year: jumlah.yearTotal }] : []);
	const jumlahCols: Col<JumlahRow>[] = [
		{ key: 'label', label: 'Keterangan', value: (r) => r.label, filter: false },
		...MON.map((m, i): Col<JumlahRow> => ({ key: `m${i + 1}`, label: m, align: 'right', value: (r) => r.months[i], format: num, filter: false })),
		{ key: 'year', label: 'Setahun', align: 'right', value: (r) => r.year, format: num, filter: false, class: 'font-semibold' }
	];
</script>

<ReportShell {leaf} subtitle="Penjualan per customer, kota & propinsi · {location} · Tahun {year}" exportTable={() => pivot!.exportTable()}>
	{#snippet filters()}
		<div class="lg:w-36">
			<Select id="rc-year" bind:value={year} options={years.map((y) => ({ value: y, label: String(y) }))} label="Tahun" />
		</div>
	{/snippet}

	<div class="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
		<div class="card p-4"><p class="text-xs text-stone-500">Customer Setahun</p><p class="mt-1 text-xl font-semibold tabular-nums">{num(jumlah?.yearTotal ?? 0)}</p></div>
		<div class="card p-4"><p class="text-xs text-stone-500">Rata-rata per Bulan</p><p class="mt-1 text-xl font-semibold tabular-nums">{num(average)}</p></div>
		<div class="card col-span-2 p-4 lg:col-span-1">
			<p class="text-xs text-stone-500">Bulan Terbanyak</p>
			<p class="mt-1 text-xl font-semibold tabular-nums">{months[peak] ? `${MONTH_NAMES[peak]} · ${num(months[peak])}` : '—'}</p>
		</div>
	</div>

	{#if jumlahError}
		<div class="card mb-2 p-4 text-sm text-rose-600">{jumlahError}</div>
	{:else if jumlahLoading && !jumlah}
		<div class="card mb-2 p-8 text-center text-sm text-stone-500">Memuat jumlah customer…</div>
	{:else}
		<div class="card overflow-clip">
			<DataTable id="report-customer:jumlah" rows={jumlahRows} columns={jumlahCols} search={false} selectable={false} rowKey={(r) => r.id} exportName="Jumlah Customer {location} {year}" maxHeight="none" />
		</div>
	{/if}
	<p class="no-print mt-2 mb-6 text-xs text-stone-400">
		Jumlah customer berbeda yang membeli (nota JUAL, tanpa nota batal) di tiap bulan. "Setahun" menghitung tiap customer sekali, jadi bukan penjumlahan 12 bulan.
	</p>

	<div class="mb-6">
		<PetaPenjualan {data} {loading} {error} {year} {location} bind:prov />
	</div>

	<div class="mb-6">
		<PenjualanPerKota {data} {loading} {error} {year} {location} bind:prov />
	</div>

	<PivotQtyPenjualan
		bind:this={pivot}
		{data}
		{loading}
		{error}
		{year}
		{location}
		id="report-customer:pivot"
		heading="Analisa Penjualan per Customer"
		dims={['customer', 'kota', 'prov', 'kat', 'dept', 'bahan', 'warna', 'size']}
		initial={['customer']}
		measures={['qty', 'amt']}
		pageSize={10}
	/>
	<p class="no-print mt-1 text-xs text-stone-400">Kota & propinsi dari master customer (propinsi = kolom wilayah); customer tanpa data masuk "Tanpa kota" / "Tanpa propinsi". Kategori, department, bahan, warna & size dari master produk.</p>

	<div class="mt-6">
		<PertumbuhanCustomer {data} {loading} {error} {location} />
	</div>

	<div class="mt-6">
		<AnalisaOtomatis scope="customer" pivot={data} {jumlah} loading={loading || jumlahLoading} {location} />
	</div>
</ReportShell>
