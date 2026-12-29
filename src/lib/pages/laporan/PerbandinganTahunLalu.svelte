<script lang="ts">
	/**
	 * Perbandingan penjualan tahun terpilih vs tahun lalu, per Kategori × bulan (Jan–Des), isi Qty atau Rp.
	 * Tiap kategori 3 baris: tahun ini, tahun lalu, naik/turun %. Data dari Report Penjualan (facts + prev).
	 */
	import { money, num } from '#lib/util/format.ts';
	import type { PivotReport } from '#lib/server/toko-report-penjualan.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';
	import { byMonth, tintCols } from '#lib/components/data/tints.ts';
	import Delta from '#lib/components/chart/Delta.svelte';

	let { data, loading, error, location }: { data: PivotReport | null; loading: boolean; error: string; location: string } = $props();

	const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
	/** = FACT_SIZE di toko-report-penjualan.ts: [design, customer, bulan, qty, nilai jual, nilai terima] */
	const STRIDE = 6;
	const ALL = 'Semua Kategori';
	/** null = sel kosong; Infinity = tahun lalu 0, tahun ini ada (tampil "baru") */
	const pctCell = (cur: number, prev: number) => (!cur && !prev ? null : prev ? ((cur - prev) / Math.abs(prev)) * 100 : Infinity);

	type Kind = 'cur' | 'prev' | 'pct';
	type Row = { id: string; kat: string; kind: Kind; tahun: string; months: (number | null)[]; total: number | null; order: number };

	let measure = $state<'qty' | 'amt'>('qty');
	const fmt = $derived(measure === 'qty' ? num : money);

	const year = $derived(data?.year ?? 0);
	const prevYear = $derived(data?.prev.year ?? 0);
	/** tahun berjalan: bulan sesudah bulan ini belum ada → kosong; bulan ini masih berjalan */
	const runMonth = $derived(data?.asOf ? Number(data.asOf.slice(5, 7)) : 13);
	const runDay = $derived(data?.asOf ? Number(data.asOf.slice(8, 10)) : 0);

	const rows = $derived.by<Row[]>(() => {
		if (!data) return [];
		const vi = measure === 'qty' ? 3 : 4;
		const cur = new Map<string, number[]>();
		const prev = new Map<string, number[]>();
		const add = (map: Map<string, number[]>, kat: string, m: number, v: number) => {
			for (const k of [kat, ALL]) {
				let arr = map.get(k);
				if (!arr) map.set(k, (arr = Array(12).fill(0)));
				arr[m] += v;
			}
		};
		const { designs, facts } = data;
		for (let i = 0; i < facts.length; i += STRIDE) add(cur, designs[facts[i]]?.[0] ?? '-', facts[i + 2] - 1, facts[i + vi]);
		for (const [kat, m, qty, amt] of data.prev.rows) add(prev, kat, m - 1, measure === 'qty' ? qty : amt);

		const kats = [...new Set([...cur.keys(), ...prev.keys()])].filter((k) => k !== ALL);
		const totalOf = (k: string) => (cur.get(k) ?? []).reduce((s, v) => s + v, 0);
		// kategori terbesar tahun ini dulu; "Semua Kategori" paling atas
		kats.sort((a, b) => totalOf(b) - totalOf(a) || (prev.get(b) ?? []).reduce((s, v) => s + v, 0) - (prev.get(a) ?? []).reduce((s, v) => s + v, 0) || a.localeCompare(b));
		const out: Row[] = [];
		[ALL, ...kats].forEach((kat, gi) => {
			const c = cur.get(kat) ?? Array(12).fill(0);
			const p = prev.get(kat) ?? Array(12).fill(0);
			const shown = (m: number) => m + 1 <= runMonth; // bulan yang sudah ada di tahun ini
			const cTot = c.reduce((s, v) => s + v, 0);
			const pTot = p.reduce((s, v) => s + v, 0);
			// total naik/turun: tahun berjalan dibanding bulan yang sama tahun lalu (Jan s.d. bulan ini)
			const pSame = p.reduce((s, v, m) => s + (shown(m) ? v : 0), 0);
			out.push(
				{ id: `${kat}|c`, kat, kind: 'cur', tahun: String(year), months: c.map((v, m) => (shown(m) ? v : null)), total: cTot, order: gi * 3 },
				{ id: `${kat}|p`, kat, kind: 'prev', tahun: String(prevYear), months: p, total: pTot, order: gi * 3 + 1 },
				{ id: `${kat}|%`, kat, kind: 'pct', tahun: '± %', months: c.map((v, m) => (shown(m) ? pctCell(v, p[m]) : null)), total: pctCell(cTot, pSame), order: gi * 3 + 2 }
			);
		});
		return out;
	});

	// snippet sel per bulan (didefinisikan di markup)
	const monthCells = [m0, m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11];
	const columns = $derived(tintCols<Row>([
		{ key: 'kat', label: 'Kategori', value: (r) => r.kat, cell: katCell, sortable: false, filter: false },
		{ key: 'tahun', label: 'Tahun', value: (r) => r.tahun, cell: tahunCell, sortable: false, filter: false },
		...MONTHS.map(
			(m, i): Col<Row> => ({
				key: `m${i + 1}`,
				label: i + 1 === runMonth && runDay ? `${m} (s.d. ${runDay})` : m,
				align: 'right',
				value: (r) => (r.months[i] === Infinity ? '' : (r.months[i] ?? '')),
				cell: monthCells[i],
				sortable: false,
				filter: false
			})
		),
		{ key: 'total', label: 'Setahun', align: 'right', value: (r) => (r.total === Infinity ? '' : (r.total ?? '')), cell: totalCell, sortable: false, filter: false, class: 'font-semibold' }
	], byMonth()));

	const rowClass = (r: Row) => (r.kind === 'pct' ? 'yoy-pct' : r.kind === 'prev' ? 'text-stone-500 dark:text-stone-400' : r.kat === ALL ? 'font-semibold' : '');
</script>

{#snippet katCell(r: Row)}{#if r.kind === 'cur'}<span class="font-medium">{r.kat}</span>{/if}{/snippet}
{#snippet tahunCell(r: Row)}<span class={r.kind === 'pct' ? 'text-xs text-stone-400' : ''}>{r.tahun}</span>{/snippet}
{#snippet value(r: Row, v: number | null)}
	{#if r.kind === 'pct'}
		{#if v != null}<Delta value={v === Infinity ? null : v} size="xs" />{/if}
	{:else if v != null}
		{v ? fmt(v) : '–'}
	{/if}
{/snippet}
{#snippet totalCell(r: Row)}{@render value(r, r.total)}{/snippet}
{#snippet m0(r: Row)}{@render value(r, r.months[0])}{/snippet}
{#snippet m1(r: Row)}{@render value(r, r.months[1])}{/snippet}
{#snippet m2(r: Row)}{@render value(r, r.months[2])}{/snippet}
{#snippet m3(r: Row)}{@render value(r, r.months[3])}{/snippet}
{#snippet m4(r: Row)}{@render value(r, r.months[4])}{/snippet}
{#snippet m5(r: Row)}{@render value(r, r.months[5])}{/snippet}
{#snippet m6(r: Row)}{@render value(r, r.months[6])}{/snippet}
{#snippet m7(r: Row)}{@render value(r, r.months[7])}{/snippet}
{#snippet m8(r: Row)}{@render value(r, r.months[8])}{/snippet}
{#snippet m9(r: Row)}{@render value(r, r.months[9])}{/snippet}
{#snippet m10(r: Row)}{@render value(r, r.months[10])}{/snippet}
{#snippet m11(r: Row)}{@render value(r, r.months[11])}{/snippet}

<section class="card overflow-clip">
	<div class="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div>
			<h2 class="font-semibold">Perbandingan Penjualan per Kategori vs Tahun Lalu</h2>
			<p class="text-xs text-stone-500">{location} · {year || '—'} vs {prevYear || '—'} · Januari–Desember · {measure === 'qty' ? 'qty (pcs)' : 'nilai jual (Rp)'}</p>
		</div>
		<div class="no-print flex items-center gap-2">
			<span class="text-xs text-stone-500">Isi:</span>
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Isi perbandingan">
				{#each [{ key: 'qty', label: 'Qty' }, { key: 'amt', label: 'Rp' }] as const as m (m.key)}
					<button
						type="button"
						class="h-8 rounded-[10px] px-3 text-sm font-medium transition {measure === m.key ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}"
						aria-pressed={measure === m.key}
						onclick={() => (measure = m.key)}>{m.label}</button
					>
				{/each}
			</div>
		</div>
	</div>

	{#if error}
		<div class="p-4 text-sm text-rose-600">{error}</div>
	{:else if loading && !data}
		<div class="p-8 text-center text-sm text-stone-500">Memuat perbandingan…</div>
	{:else}
		{#key measure}
			<DataTable
				id="report-penjualan:yoy-kategori"
				{rows}
				{columns}
				freeze={2}
				selectable={false}
				rowKey={(r) => r.id}
				{rowClass}
				searchPlaceholder="Cari kategori…"
				exportName="Perbandingan Penjualan {year} vs {prevYear} {location}"
				empty="Tidak ada penjualan pada {year} maupun {prevYear}"
			/>
		{/key}
	{/if}
</section>
<p class="no-print mt-2 text-xs text-stone-400">
	Tiap kategori: baris {year || 'tahun ini'}, baris {prevYear || 'tahun lalu'}, lalu naik/turun %. Nilai jual = qty × harga − diskon per baris (nota JUAL, tanpa nota batal); toko & brand sama untuk kedua tahun.
	{#if data?.asOf}
		Tahun berjalan: bulan sesudah {MONTH_NAMES[runMonth - 1]} masih kosong, {MONTH_NAMES[runMonth - 1]} baru s.d. tanggal {runDay} (dibanding {MONTH_NAMES[runMonth - 1]} {prevYear} penuh); ± % kolom Setahun membandingkan Jan–{MONTHS[runMonth - 1]} kedua tahun.
	{/if}
</p>

<style>
	:global(tr.yoy-pct td) {
		border-bottom-color: var(--color-stone-200);
	}
</style>
