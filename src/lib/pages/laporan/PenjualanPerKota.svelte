<script lang="ts">
	/**
	 * Report Customer: komposisi penjualan setahun per kota customer (grafik bulat, 20 kota terbesar + "Lainnya")
	 * dan tabel semua kota. Isi: nilai jual (Rp), qty, atau jumlah customer berbeda yang membeli.
	 * Data pivot yang sama dengan Analisa Penjualan per Customer (toko-report-penjualan.ts); kota dari master customer.
	 */
	import { money, num, short } from '#lib/util/format.ts';
	import type { PivotReport } from '#lib/server/toko-report-penjualan.ts';
	import Donut, { type Slice } from '#lib/components/chart/Donut.svelte';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';

	let { data, loading, error, year, location }: { data: PivotReport | null; loading: boolean; error: string; year: number; location: string } = $props();

	/** = FACT_SIZE di toko-report-penjualan.ts: [design, customer, bulan, qty, nilai jual, nilai terima] */
	const STRIDE = 6;
	/** kota bernama di grafik; sisanya digabung "Lainnya" */
	const TOP = 20;
	/**
	 * warna kota ke-i: 5 warna palet bergiliran (potongan bersebelahan selalu beda warna),
	 * tiap putaran lebih muda (100% → 70% → 45% → 25%) supaya 20 kota tetap bisa dibedakan
	 */
	const TINTS = [100, 70, 45, 25];
	const colorOf = (i: number) => {
		const hue = `var(--viz-${(i % 5) + 1})`;
		const t = TINTS[Math.floor(i / 5) % TINTS.length];
		return t === 100 ? hue : `color-mix(in oklab, ${hue} ${t}%, var(--viz-surface))`;
	};
	const OTHER = '\u0000lainnya';

	type Measure = 'amt' | 'qty' | 'cust';
	const MEASURES: { key: Measure; label: string; center: string }[] = [
		{ key: 'amt', label: 'Rp', center: 'Total penjualan' },
		{ key: 'qty', label: 'Qty', center: 'Total qty' },
		{ key: 'cust', label: 'Customer', center: 'Total customer' }
	];
	let measure = $state<Measure>('amt');
	let selected = $state('');

	type Row = { id: string; kota: string; amt: number; qty: number; cust: number; share: number };
	const rows = $derived.by<Row[]>(() => {
		if (!data) return [];
		const kotas = data.kotas ?? [];
		const m = new Map<string, { amt: number; qty: number; cust: Set<number> }>();
		for (let i = 0; i < data.facts.length; i += STRIDE) {
			const ci = data.facts[i + 1];
			const kota = kotas[ci] ?? 'Tanpa kota';
			let r = m.get(kota);
			if (!r) m.set(kota, (r = { amt: 0, qty: 0, cust: new Set() }));
			r.qty += data.facts[i + 3];
			r.amt += data.facts[i + 4];
			r.cust.add(ci);
		}
		const list = [...m.entries()].map(([kota, r]) => ({ id: kota, kota, amt: r.amt, qty: r.qty, cust: r.cust.size, share: 0 })).filter((r) => r.amt || r.qty);
		const total = list.reduce((t, r) => t + r[measure], 0);
		for (const r of list) r.share = total ? (r[measure] / total) * 100 : 0;
		return list.sort((a, b) => b[measure] - a[measure] || a.kota.localeCompare(b.kota));
	});

	const topKeys = $derived(new Set(rows.slice(0, TOP).map((r) => r.kota)));
	const slices = $derived.by<Slice[]>(() => {
		const out: Slice[] = rows.slice(0, TOP).map((r, i) => ({ key: r.kota, label: r.kota, value: r[measure], color: colorOf(i) }));
		const rest = rows.slice(TOP);
		if (rest.length) out.push({ key: OTHER, label: `Lainnya (${num(rest.length)} kota)`, value: rest.reduce((t, r) => t + r[measure], 0), color: 'var(--viz-muted)' });
		return out;
	});
	/** klik segmen / legenda: tabel hanya kota itu (atau kota-kota di "Lainnya"); klik lagi untuk semua */
	const shown = $derived(!selected ? rows : selected === OTHER ? rows.filter((r) => !topKeys.has(r.kota)) : rows.filter((r) => r.kota === selected));
	const selectedLabel = $derived(selected === OTHER ? 'kota lainnya' : selected);

	const fmt = $derived(measure === 'amt' ? short : measure === 'qty' ? (v: number) => `${num(v)} pcs` : (v: number) => `${num(v)} customer`);
	const pct = (v: number) => `${v.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;
	const columns = $derived<Col<Row>[]>([
		{ key: 'kota', label: 'Kota', value: (r) => r.kota, class: 'font-medium' },
		{ key: 'cust', label: 'Customer', align: 'right', value: (r) => r.cust, format: num, sum: true },
		{ key: 'qty', label: 'Qty', align: 'right', value: (r) => r.qty, format: num, sum: true },
		{ key: 'amt', label: 'Penjualan', align: 'right', value: (r) => r.amt, format: money, sum: true },
		{ key: 'share', label: `Porsi ${MEASURES.find((x) => x.key === measure)?.label}`, align: 'right', value: (r) => r.share, format: pct, filter: false }
	]);
	const segCls = (on: boolean) => `h-8 rounded-[10px] px-3 text-sm font-medium transition ${on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`;
</script>

<section class="card overflow-clip">
	<div class="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div>
			<h2 class="font-semibold">Penjualan per Kota</h2>
			<p class="text-xs text-stone-500">{location} · Tahun {year} · {num(rows.length)} kota</p>
		</div>
		<div class="no-print flex items-center gap-2">
			<span class="text-xs text-stone-500">Isi:</span>
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Isi grafik kota">
				{#each MEASURES as m (m.key)}
					<button type="button" class={segCls(measure === m.key)} aria-pressed={measure === m.key} onclick={() => (measure = m.key)}>{m.label}</button>
				{/each}
			</div>
		</div>
	</div>

	{#if error}
		<div class="p-4 text-sm text-rose-600">{error}</div>
	{:else if loading && !data}
		<div class="p-8 text-center text-sm text-stone-500">Memuat penjualan per kota…</div>
	{:else if !rows.length}
		<div class="p-8 text-center text-sm text-stone-400">Tidak ada penjualan pada tahun {year}</div>
	{:else}
		<div class="grid gap-4 p-4 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
			<div>
				<Donut items={slices} {fmt} centerLabel={MEASURES.find((x) => x.key === measure)?.center ?? ''} {selected} onselect={(k) => (selected = selected === k ? '' : k)} />
			</div>
			<div class="min-w-0">
				{#if selected}
					<p class="mb-2 flex items-center justify-between gap-2 text-xs text-stone-500">
						<span>Menampilkan <b class="font-medium text-stone-700 dark:text-stone-200">{selectedLabel}</b></span>
						<button type="button" class="btn btn-ghost btn-sm" onclick={() => (selected = '')}>Semua kota</button>
					</p>
				{/if}
				<div class="overflow-clip rounded-xl border border-stone-100 dark:border-stone-800">
					{#key measure}
						<DataTable
							id="report-customer:kota"
							rows={shown}
							{columns}
							selectable={false}
							rowKey={(r) => r.id}
							initialSort={{ key: measure, dir: -1 }}
							searchPlaceholder="Cari kota…"
							exportName="Penjualan per Kota {location} {year}"
							empty="Tidak ada kota"
							pageSize={10}
						/>
					{/key}
				</div>
			</div>
		</div>
	{/if}
</section>
<p class="no-print mt-2 text-xs text-stone-400">
	Porsi penjualan setahun per kota customer (nota JUAL, tanpa nota batal); Rp = qty × harga − diskon per baris, Customer = jumlah customer berbeda yang membeli. Grafik menampilkan {TOP} kota terbesar, sisanya digabung
	"Lainnya"; klik potongan grafik untuk menampilkan kota itu saja di tabel. Kota dari master customer; customer tanpa kota masuk "Tanpa kota".
</p>
