<script lang="ts" module>
	export type PivotDim = 'kat' | 'dept' | 'design' | 'supplier' | 'customer' | 'kota' | 'prov' | 'spg' | 'bahan' | 'warna' | 'size';
	/** isi pivot: qty (pcs), nilai jual (Rp), laba kotor (nilai jual − nilai terima toko), harga jual rata-rata per pcs (nilai jual ÷ qty) */
	export type PivotMeasure = 'qty' | 'amt' | 'laba' | 'avg';
</script>

<script lang="ts">
	/**
	 * Kartu pivot penjualan Januari–Desember (data dari toko-report-penjualan.ts), dirangkum menurut kolom baris
	 * yang dipilih. Dipakai Report Penjualan (qty / Rp per semua kolom, laba kotor & harga jual rata-rata per kategori)
	 * & Report Supplier (qty per Supplier, Kategori & Department). Bahan, Warna & Size hanya ada bila data pivot memuat detail
	 * (Report Customer, toko-report-penjualan.ts `detail`).
	 */
	import { money, num } from '#lib/util/format.ts';
	import { tableOf } from '#lib/util/export.ts';
	import type { PivotReport } from '#lib/server/toko-report-penjualan.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';
	import { byMonth, tintCols } from '#lib/components/data/tints.ts';

	let {
		data,
		loading,
		error,
		year,
		location,
		id,
		dims: allowed = ['kat', 'dept', 'design', 'supplier', 'customer', 'kota', 'prov', 'spg'],
		initial = ['kat'],
		measures = ['qty'],
		heading,
		pageSize,
		maxHeight
	}: {
		data: PivotReport | null;
		loading: boolean;
		error: string;
		year: number;
		location: string;
		/** kunci penyimpanan pengaturan tabel */
		id: string;
		/** kolom baris yang bisa dipilih, urut tampil; satu saja = tanpa tombol Baris */
		dims?: PivotDim[];
		/** kolom baris yang aktif saat dibuka */
		initial?: PivotDim[];
		/** isi yang bisa dipilih (yang pertama aktif saat dibuka); satu saja = tanpa tombol Isi */
		measures?: PivotMeasure[];
		/** judul kartu; default "Pivot <isi>" */
		heading?: string;
		/** isi: tampil per halaman (N baris) dengan nomor halaman di bawah */
		pageSize?: number;
		maxHeight?: string;
	} = $props();

	const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	const LABELS: Record<PivotDim, string> = {
		kat: 'Kategori',
		dept: 'Department',
		design: 'Nama Design',
		supplier: 'Supplier',
		customer: 'Customer',
		kota: 'Kota',
		prov: 'Propinsi',
		spg: 'SPG / Sales',
		bahan: 'Bahan',
		warna: 'Warna',
		size: 'Size'
	};
	/** urutan tetap untuk kunci rangkuman & urutan baris bila total sama */
	const ALL_DIMS: PivotDim[] = ['kat', 'dept', 'design', 'supplier', 'customer', 'kota', 'prov', 'spg', 'bahan', 'warna', 'size'];
	const MEASURES: Record<PivotMeasure, { label: string; title: string }> = {
		qty: { label: 'Qty', title: 'Qty Penjualan' },
		amt: { label: 'Rp', title: 'Nilai Penjualan (Rp)' },
		laba: { label: 'Laba Kotor', title: 'Laba Kotor' },
		avg: { label: 'Rata-rata / pcs', title: 'Harga Jual Rata-rata / pcs' }
	};
	/** jumlah angka per baris facts = FACT_SIZE di toko-report-penjualan.ts: [design, customer, bulan, qty, nilai jual, nilai terima] */
	const STRIDE = 6;
	type Row = Record<PivotDim, string> & { id: string; months: number[]; total: number; qty: number; jual: number; terima: number; qtyM: number[]; jualM: number[] };

	// svelte-ignore state_referenced_locally
	let active = $state<Record<PivotDim, boolean>>({ ...(Object.fromEntries(ALL_DIMS.map((k) => [k, false])) as Record<PivotDim, boolean>), ...Object.fromEntries(initial.map((k) => [k, true])) });
	let query = $state('');
	// svelte-ignore state_referenced_locally
	let measure = $state<PivotMeasure>(measures[0] ?? 'qty');

	const isQty = $derived(measure === 'qty');
	const isLaba = $derived(measure === 'laba');
	const isAvg = $derived(measure === 'avg');
	/** rata-rata per pcs: kosong bila tidak ada qty */
	const avgOf = (jual: number, qty: number) => (qty > 0 ? Math.round(jual / qty) : 0);
	const fmt = $derived(isQty ? num : money);
	const title = $derived(MEASURES[measure].title);
	const options = $derived(allowed.map((key) => ({ key, label: LABELS[key] })));
	const dims = $derived(options.filter((d) => active[d.key]));
	const dimsKey = $derived(dims.map((d) => d.key).join(','));
	const placeholder = $derived(`Cari ${options.map((d) => d.label.toLowerCase()).join(', ')}…`);
	const pct = (laba: number, jual: number) => (jual ? (laba / jual) * 100 : null);
	const fmtPct = (v: number | null) => (v == null ? '' : `${v.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);

	/** rangkum fakta (design × customer × bulan) menurut kolom baris yang aktif */
	const rows = $derived.by<Row[]>(() => {
		if (!data) return [];
		const { designs, customers, spgs, kotas, provs, facts } = data;
		const use = Object.fromEntries(allowed.map((k) => [k, active[k]])) as Partial<Record<PivotDim, boolean>>;
		const groups = new Map<string, Row>();
		for (let i = 0; i < facts.length; i += STRIDE) {
			const [kat, dept, design, supplier, bahan = '-', warna = '-', size = '-'] = designs[facts[i]] ?? ['-', '-', '-', '-'];
			const ci = facts[i + 1];
			const attr: Record<PivotDim, string> = {
				kat,
				dept,
				design,
				supplier,
				customer: customers[ci] ?? '-',
				spg: spgs?.[ci] ?? 'Tanpa sales',
				kota: kotas?.[ci] ?? 'Tanpa kota',
				prov: provs?.[ci] ?? 'Tanpa propinsi',
				bahan,
				warna,
				size
			};
			const key = ALL_DIMS.map((k) => (use[k] ? attr[k] : '')).join('\x1f');
			let row = groups.get(key);
			if (!row) {
				row = { ...(Object.fromEntries(ALL_DIMS.map((k) => [k, use[k] ? attr[k] : ''])) as Record<PivotDim, string>), id: key, months: Array(12).fill(0), total: 0, qty: 0, jual: 0, terima: 0, qtyM: Array(12).fill(0), jualM: Array(12).fill(0) };
				groups.set(key, row);
			}
			const m = facts[i + 2] - 1;
			const qty = facts[i + 3];
			const jual = facts[i + 4];
			const terima = facts[i + 5];
			const v = measure === 'qty' ? qty : measure === 'amt' ? jual : jual - terima;
			row.months[m] += v;
			row.total += v;
			row.qty += qty;
			row.jual += jual;
			row.terima += terima;
			row.qtyM[m] += qty;
			row.jualM[m] += jual;
		}
		// rata-rata per pcs dihitung setelah dijumlah (bukan rata-rata dari rata-rata)
		if (measure === 'avg')
			for (const row of groups.values()) {
				row.months = row.months.map((_, m) => avgOf(row.jualM[m], row.qtyM[m]));
				row.total = avgOf(row.jual, row.qty);
			}
		for (const [key, row] of groups) if (!row.total && row.months.every((v) => !v) && !row.jual) groups.delete(key);
		// terbanyak dulu; total sama → urut nama
		return [...groups.values()].sort((a, b) => b.total - a.total || ALL_DIMS.reduce((c, k) => c || a[k].localeCompare(b[k]), 0));
	});
	const grandTotal = $derived(rows.reduce((s, r) => s + r.total, 0));
	const grandJual = $derived(rows.reduce((s, r) => s + r.jual, 0));
	const grandQty = $derived(rows.reduce((s, r) => s + r.qty, 0));

	const columns = $derived(tintCols<Row>([
		...dims.map((d): Col<Row> => ({ key: d.key, label: d.label, value: (r) => r[d.key] })),
		...MONTHS.map((m, i): Col<Row> => ({ key: `m${i + 1}`, label: m, align: 'right', value: (r) => r.months[i], format: (v) => (v ? fmt(v) : ''), sum: !isAvg })),
		{ key: 'total', label: isLaba ? 'Total Laba' : isAvg ? 'Setahun' : 'Total', align: 'right', value: (r) => r.total, format: fmt, sum: !isAvg, class: 'font-semibold' },
		...(isAvg
			? ([
					{ key: 'qty', label: 'Qty', align: 'right', value: (r) => r.qty, format: num, sum: true },
					{ key: 'jual', label: 'Penjualan', align: 'right', value: (r) => r.jual, format: money, sum: true }
				] satisfies Col<Row>[])
			: []),
		...(isLaba
			? ([
					{ key: 'jual', label: 'Penjualan', align: 'right', value: (r) => r.jual, format: money, sum: true },
					{ key: 'terima', label: 'Nilai Terima', align: 'right', value: (r) => r.terima, format: money, sum: true },
					{ key: 'margin', label: 'Margin', align: 'right', value: (r) => pct(r.total, r.jual) ?? 0, format: (v) => fmtPct(v), filter: false }
				] satisfies Col<Row>[])
			: [])
	], byMonth(['qty', 'jual', 'terima', 'margin'])));

	function toggle(key: PivotDim) {
		// minimal satu kolom baris tetap aktif
		if (active[key] && dims.length === 1) return;
		active[key] = !active[key];
	}

	/** semua baris pivot sesuai kolom baris & isi yang aktif, untuk Export halaman */
	export function exportTable() {
		return tableOf(
			`${title} ${location} ${year}`,
			[...dims.map((d) => d.label), ...MONTHS, isLaba ? 'Total Laba' : isAvg ? 'Setahun' : 'Total', ...(isLaba ? ['Penjualan', 'Nilai Terima', 'Margin %'] : isAvg ? ['Qty', 'Penjualan'] : [])],
			rows.map((r) => [
				...dims.map((d) => r[d.key]),
				...r.months,
				r.total,
				...(isLaba ? [r.jual, r.terima, Math.round((pct(r.total, r.jual) ?? 0) * 10) / 10] : isAvg ? [r.qty, r.jual] : [])
			])
		);
	}

	const segCls = (on: boolean) => `h-8 rounded-[10px] px-3 text-sm font-medium transition ${on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`;
</script>

<section class="card overflow-clip">
	<div class="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div>
			<h2 class="font-semibold">{heading ?? `Pivot ${title}${options.length === 1 ? ` per ${options[0].label}` : ''}`}</h2>
			<p class="text-xs text-stone-500">
				{location} · Tahun {year} · {num(rows.length)} baris ·
				{#if isQty}{num(grandTotal)} pcs{:else if isAvg}rata-rata setahun {money(avgOf(grandJual, grandQty))} / pcs{:else if isLaba}{money(grandTotal)} · margin {fmtPct(pct(grandTotal, grandJual)) || '—'}{:else}{money(grandTotal)}{/if}
			</p>
		</div>
		<div class="no-print flex flex-wrap items-center gap-2">
			{#if measures.length > 1}
				<span class="text-xs text-stone-500">Isi:</span>
				<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Isi pivot">
					{#each measures as m (m)}
						<button type="button" class={segCls(measure === m)} aria-pressed={measure === m} onclick={() => (measure = m)}>{MEASURES[m].label}</button>
					{/each}
				</div>
			{/if}
			{#if options.length > 1}
				<span class="text-xs text-stone-500">Baris:</span>
				<div class="inline-flex flex-wrap rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Kolom baris pivot">
					{#each options as d (d.key)}
						<button type="button" class={segCls(active[d.key])} aria-pressed={active[d.key]} onclick={() => toggle(d.key)}>{d.label}</button>
					{/each}
				</div>
			{/if}
		</div>
	</div>

	{#if error}
		<div class="p-4 text-sm text-rose-600">{error}</div>
	{:else if loading && !data}
		<div class="p-8 text-center text-sm text-stone-500">Memuat pivot…</div>
	{:else}
		<!-- kolom berubah saat pilihan baris / isi berubah → tabel dibuat ulang -->
		{#key `${dimsKey}|${measure}`}
			<DataTable
				id="{id}:{dimsKey}"
				{rows}
				{columns}
				bind:query
				freeze={dims.length}
				selectable={false}
				rowKey={(r) => r.id}
				initialSort={{ key: 'total', dir: -1 }}
				searchPlaceholder={placeholder}
				exportName="Pivot {title} {location} {year}"
				empty="Tidak ada penjualan pada tahun {year}"
				rowClass={isLaba ? (r) => (r.total < 0 ? 'text-rose-600 dark:text-rose-400' : '') : undefined}
				{maxHeight}
				{pageSize}
			/>
		{/key}
	{/if}
</section>
<p class="no-print mt-2 text-xs text-stone-400">
	{#if isAvg}
		Harga jual rata-rata per pcs = nilai jual (qty × harga − diskon per baris) ÷ qty terjual pada bulan itu; "Setahun" = total nilai jual ÷ total qty setahun. Nota JUAL, tanpa nota batal.
	{:else if isLaba}
		Laba kotor = nilai jual (qty × harga − diskon per baris) − nilai terima toko (qty × harga terima toko). Margin = laba kotor ÷ penjualan. Nota JUAL, tanpa nota batal.
	{:else}
		{measures.includes('amt') ? 'Qty barang terjual / nilai penjualan (qty × harga − diskon per baris)' : 'Qty barang terjual'} (nota JUAL, tanpa nota batal).
		{#if options.length > 1}Klik tombol Baris untuk merangkum per kolom yang dipilih;{/if} filter per kolom ada di judul tabel.
	{/if}
</p>
