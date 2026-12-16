<script lang="ts">
	/**
	 * Laporan Mutasi Stok Toko dalam bentuk pivot: saldo awal, masuk, keluar, saldo akhir & nilai persediaan dirangkum menurut
	 * kolom baris yang dipilih (Kategori, Department, Bahan, Warna, Size, Produk — boleh lebih dari satu).
	 * Isi Qty (pcs) atau Rp (qty × harga beli = kolom hjual master produk).
	 * Baris Produk = rincian per artikel; klik barisnya membuka kartu stok. Data dari toko-stock-report.ts (per artikel).
	 * Hanya toko EQUALTREV Parahyangan (T002, dikunci di server).
	 */
	import { goto } from '$app/navigation';
	import { api } from '#lib/util/api.ts';
	import { date as fdate, money, monthStart, num, today } from '#lib/util/format.ts';
	import { tableOf } from '#lib/util/export.ts';
	import type { Leaf } from '#lib/domain/menu.ts';
	import type { TokoStockMutation, TokoStockRow } from '#lib/server/toko-stock-report.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';
	import PeriodFilter from './PeriodFilter.svelte';
	import ReportShell from './ReportShell.svelte';
	import TerimaVsJual from './TerimaVsJual.svelte';
	import RencanaProduksiBulanan from './RencanaProduksiBulanan.svelte';

	let { leaf }: { leaf: Leaf } = $props();

	let from = $state(monthStart());
	let to = $state(today());
	/** = TOKO_PARAHYANGAN di equal.ts */
	const storeId = 'T002';
	let onlyMoving = $state(false);
	let query = $state('');
	let report = $state<TokoStockMutation | null>(null);
	let loading = $state(false);
	let error = $state('');
	let requestNo = 0;

	$effect(() => {
		const params = new URLSearchParams({ mode: 'mutation', from, to, moving: onlyMoving ? '1' : '0' });
		const current = ++requestNo;
		loading = true;
		error = '';
		api<TokoStockMutation>(`/api/stok/laporan?${params}`)
			.then((result) => {
				if (current === requestNo) report = result;
			})
			.catch((e: unknown) => {
				if (current === requestNo) error = e instanceof Error ? e.message : 'Laporan mutasi stok gagal dimuat';
			})
			.finally(() => {
				if (current === requestNo) loading = false;
			});
		return () => {
			requestNo++;
		};
	});

	const items = $derived(report?.rows ?? []);
	const total = $derived(items.reduce((a, r) => ({ open: a.open + r.open, in: a.in + r.in, out: a.out + r.out, close: a.close + r.close, value: a.value + r.close * r.price }), { open: 0, in: 0, out: 0, close: 0, value: 0 }));
	const location = 'Toko EQUALTREV Parahyangan';
	const cardPath = $derived(leaf.path.replace(/mutasi-stok$/, 'kartu-stok'));

	/* ---------------- pivot ---------------- */
	type Dim = 'kat' | 'dept' | 'bahan' | 'warna' | 'size' | 'produk';
	const DIMS: { key: Dim; label: string }[] = [
		{ key: 'kat', label: 'Kategori' },
		{ key: 'dept', label: 'Department' },
		{ key: 'bahan', label: 'Bahan' },
		{ key: 'warna', label: 'Warna' },
		{ key: 'size', label: 'Size' },
		{ key: 'produk', label: 'Produk' }
	];
	let active = $state<Record<Dim, boolean>>({ kat: true, dept: false, bahan: false, warna: false, size: false, produk: false });
	const dims = $derived(DIMS.filter((d) => active[d.key]));
	const dimsKey = $derived(dims.map((d) => d.key).join(','));
	const byProduct = $derived(active.produk);
	function toggle(key: Dim) {
		// minimal satu kolom baris tetap aktif
		if (active[key] && dims.length === 1) return;
		active[key] = !active[key];
	}

	/** isi pivot: qty (pcs) atau Rp (qty × harga beli) */
	let measure = $state<'qty' | 'rp'>('qty');
	const isRp = $derived(measure === 'rp');
	type Amounts = { open: number; in: number; out: number; close: number };
	type Row = { id: string; labels: Partial<Record<Exclude<Dim, 'produk'>, string>>; code: string; name: string; productId: string; qty: Amounts; rp: Amounts };
	const label = (r: TokoStockRow, k: Exclude<Dim, 'produk'>) => r[k];
	const rows = $derived.by<Row[]>(() => {
		const attrs = dims.filter((d) => d.key !== 'produk').map((d) => d.key as Exclude<Dim, 'produk'>);
		const groups = new Map<string, Row>();
		for (const r of items) {
			const key = [...attrs.map((k) => label(r, k)), byProduct ? r.id : ''].join('\x1f');
			let g = groups.get(key);
			if (!g) {
				g = {
					id: key,
					labels: Object.fromEntries(attrs.map((k) => [k, label(r, k)])),
					code: byProduct ? r.code : '',
					name: byProduct ? r.name : '',
					productId: byProduct ? r.id : '',
					qty: { open: 0, in: 0, out: 0, close: 0 },
					rp: { open: 0, in: 0, out: 0, close: 0 }
				};
				groups.set(key, g);
			}
			for (const k of ['open', 'in', 'out', 'close'] as const) {
				g.qty[k] += r[k];
				g.rp[k] += r[k] * r.price;
			}
		}
		return [...groups.values()];
	});

	const columns = $derived<Col<Row>[]>([
		...dims.filter((d) => d.key !== 'produk').map((d): Col<Row> => ({ key: d.key, label: d.label, value: (r) => r.labels[d.key as Exclude<Dim, 'produk'>] ?? '' })),
		...(byProduct
			? ([
					{ key: 'code', label: 'Kode', value: (r) => r.code, class: 'font-mono text-xs' },
					{ key: 'name', label: 'Nama', value: (r) => r.name }
				] satisfies Col<Row>[])
			: []),
		{ key: 'open', label: 'Awal', align: 'right', value: (r) => r[measure].open, format: isRp ? money : num, sum: true },
		{ key: 'in', label: 'Masuk', align: 'right', value: (r) => r[measure].in, format: isRp ? money : num, sum: true },
		{ key: 'out', label: 'Keluar', align: 'right', value: (r) => r[measure].out, format: isRp ? money : num, sum: true },
		{ key: 'close', label: 'Akhir', align: 'right', value: (r) => r[measure].close, format: isRp ? money : num, sum: true, class: 'font-semibold' },
	]);
	const openCard = (r: Row) => goto(`${cardPath}?item=${encodeURIComponent(r.productId)}&from=${from}&to=${to}&store=${storeId}`);

	function exportData() {
		const unit = isRp ? ' (Rp)' : '';
		const heads = [...dims.filter((d) => d.key !== 'produk').map((d) => d.label), ...(byProduct ? ['Kode', 'Nama'] : []), `Awal${unit}`, `Masuk${unit}`, `Keluar${unit}`, `Akhir${unit}`];
		return tableOf(
			`Mutasi Stok ${isRp ? 'Rp ' : ''}${location} ${from} sd ${to}`,
			heads,
			rows.map((r) => {
				const a = r[measure];
				return [...dims.filter((d) => d.key !== 'produk').map((d) => r.labels[d.key as Exclude<Dim, 'produk'>] ?? ''), ...(byProduct ? [r.code, r.name] : []), a.open, a.in, a.out, a.close];
			})
		);
	}
	const segCls = (on: boolean) => `h-8 rounded-[10px] px-3 text-sm font-medium transition ${on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`;
</script>

<ReportShell {leaf} subtitle="{location} · {fdate(from)} – {fdate(to)}" exportTable={exportData}>
	{#snippet filters()}
		<PeriodFilter bind:from bind:to />
		<label class="flex h-10 items-center gap-2 text-sm lg:h-9">
			<input type="checkbox" class="size-4 accent-brand-600" bind:checked={onlyMoving} /> Hanya item bermutasi
		</label>
	{/snippet}

	<div class="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
		<div class="card p-4"><p class="text-xs text-stone-500">Saldo Awal</p><p class="mt-1 text-xl font-semibold tabular-nums">{num(total.open)}</p></div>
		<div class="card p-4"><p class="text-xs text-stone-500">Masuk</p><p class="mt-1 text-xl font-semibold text-emerald-600 tabular-nums">+{num(total.in)}</p></div>
		<div class="card p-4"><p class="text-xs text-stone-500">Keluar</p><p class="mt-1 text-xl font-semibold text-rose-600 tabular-nums">-{num(total.out)}</p></div>
		<div class="card p-4"><p class="text-xs text-stone-500">Saldo Akhir</p><p class="mt-1 text-xl font-semibold tabular-nums">{num(total.close)}</p></div>
		<div class="card p-4"><p class="text-xs text-stone-500">Nilai Persediaan</p><p class="mt-1 text-base font-semibold tabular-nums sm:text-xl">Rp {money(total.value)}</p></div>
	</div>

	{#if error}
		<div class="card p-4 text-sm text-rose-600">{error}</div>
	{:else if report && !report.ready}
		<div class="card p-4 text-sm text-stone-500">Saldo awal toko belum tersedia untuk bulan {fdate(from)}.</div>
	{:else if loading && !report}
		<div class="card p-8 text-center text-sm text-stone-500">Memuat mutasi stok…</div>
	{:else}
		<section class="card overflow-clip">
			<div class="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
				<div>
					<h2 class="font-semibold">Pivot Mutasi Stok {isRp ? 'Rp' : 'Qty'}</h2>
					<p class="text-xs text-stone-500">{location} · {fdate(from)} – {fdate(to)} · {num(rows.length)} baris</p>
				</div>
				<div class="no-print flex flex-wrap items-center gap-2">
					<span class="text-xs text-stone-500">Isi:</span>
					<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Isi pivot">
						<button type="button" class={segCls(!isRp)} aria-pressed={!isRp} onclick={() => (measure = 'qty')}>Qty</button>
						<button type="button" class={segCls(isRp)} aria-pressed={isRp} onclick={() => (measure = 'rp')}>Rp</button>
					</div>
					<span class="text-xs text-stone-500">Baris:</span>
					<div class="inline-flex flex-wrap rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Kolom baris pivot">
						{#each DIMS as d (d.key)}
							<button type="button" class={segCls(active[d.key])} aria-pressed={active[d.key]} onclick={() => toggle(d.key)}>{d.label}</button>
						{/each}
					</div>
				</div>
			</div>
			<!-- kolom berubah saat pilihan baris berubah → tabel dibuat ulang -->
			{#key `${dimsKey}|${measure}`}
				<DataTable
					id="toko-mutasi-stok:{dimsKey}:{measure}"
					{rows}
					{columns}
					bind:query
					freeze={dims.length + (byProduct ? 1 : 0)}
					selectable={false}
					rowKey={(r) => r.id}
					initialSort={{ key: 'close', dir: -1 }}
					searchPlaceholder="Cari {dims.map((d) => d.label.toLowerCase()).join(', ')}…"
					exportName="Mutasi Stok {isRp ? 'Rp ' : ''}{location} {from} sd {to}"
					onrow={byProduct ? openCard : undefined}
				/>
			{/key}
		</section>
		<p class="no-print mt-2 text-xs text-stone-400">
			Klik tombol Baris untuk merangkum per kolom yang dipilih (boleh lebih dari satu); filter per kolom ada di judul tabel. Pilih Produk untuk rincian per artikel — klik barisnya untuk membuka kartu stok.
			Masuk = terima + retur jual, Keluar = jual + retur ke gudang. Isi Rp = qty × harga beli (kolom hjual master produk) untuk Awal, Masuk, Keluar & Akhir (Akhir Rp = nilai persediaan).
		</p>
	{/if}

	<!-- penerimaan vs jual per bulan setahun (tahun dari tanggal akhir periode) -->
	<TerimaVsJual year={+to.slice(0, 4)} {location} />

	<!-- persiapan produksi per bulan dari penjualan tahun sebelumnya (disejajarkan menurut Lebaran) -->
	<RencanaProduksiBulanan year={+to.slice(0, 4)} {location} />
</ReportShell>
