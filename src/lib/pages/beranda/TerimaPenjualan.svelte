<script lang="ts">
	/**
	 * Kartu Dashboard: barang diterima toko & penjualan per hari / minggu pada periode Dashboard, masing-masing dibandingkan periode
	 * sebelumnya (bulan ini → bulan lalu s.d. tanggal yang sama; garis putus-putus). Penjualan dari data Dashboard (ikut semua filter);
	 * terima dari /api/terima (nota TERIMA toko, sama dengan Barang masuk di kartu Masuk, Jual & Stok; ikut filter kategori saja).
	 */
	import MultiLine, { type LineSeries, type TipRow } from '#lib/components/chart/MultiLine.svelte';
	import Delta from '#lib/components/chart/Delta.svelte';
	import { ApiError } from '#lib/util/api.ts';
	import { money, num, short } from '#lib/util/format.ts';
	import { pctChange, type Stats } from './penjualan.ts';
	import { loadTerima, type Terima } from './terima.ts';

	type Bucket = { from: string; to: string };
	let {
		buckets,
		prevBuckets,
		sales,
		prevSales,
		daily,
		prevLabel,
		periodText,
		prevPeriodText,
		category = '',
		filtered = false,
		showTerima,
		refresh = 0
	}: {
		buckets: Bucket[];
		prevBuckets: Bucket[];
		/** penjualan per titik (urutan sama dengan `buckets` / `prevBuckets`) */
		sales: Stats[];
		prevSales: Stats[];
		/** satu titik = satu hari (false: satu minggu) */
		daily: boolean;
		prevLabel: string;
		periodText: string;
		prevPeriodText: string;
		category?: string;
		/** ada filter customer / jenis bayar (tidak berlaku untuk terima) */
		filtered?: boolean;
		/** pengguna berhak melihat data barang masuk */
		showTerima: boolean;
		/** naik saat Dashboard di-refresh → muat ulang paksa */
		refresh?: number;
	} = $props();

	let measure = $state<'nilai' | 'qty'>('qty');
	/** tampilkan pembanding (bulan lalu / periode sebelumnya)? Awal: tanpa pembanding */
	let compare = $state(false);
	const isQty = $derived(measure === 'qty');
	const fmt = $derived(isQty ? (v: number) => `${num(v)} pcs` : short);
	const full = $derived(isQty ? (v: number) => `${num(v)} pcs` : money);

	const from = $derived(prevBuckets[0]?.from ?? buckets[0]?.from ?? '');
	const to = $derived(buckets.at(-1)?.to ?? '');
	let terima = $state.raw<Terima | null>(null);
	let error = $state('');
	let seq = 0;
	let lastRefresh = 0;
	$effect(() => {
		const [f, t] = [from, to];
		const fresh = refresh !== lastRefresh;
		lastRefresh = refresh;
		if (!showTerima || !f || !t) return;
		const my = ++seq;
		error = '';
		loadTerima(f, t, fresh)
			.then((r) => my === seq && (terima = r))
			.catch((e) => my === seq && (error = e instanceof ApiError ? e.message : 'Data terima barang gagal dimuat'));
	});
	/** hanya data yang sesuai periode terpilih (hindari sekilas periode lama) */
	const cur = $derived(showTerima && terima && terima.from === from && terima.to === to ? terima : null);

	const lastName = $derived(prevLabel.toLowerCase());
	const terimaOf = (bs: Bucket[]) => bs.map((b) => cur!.sum(b.from, b.to, category, measure));
	const salesOf = (list: Stats[]) => list.map((x) => (isQty ? x.qty : x.sales));
	/** urutan ini juga urutan legenda & keterangan saat kursor di grafik */
	const series = $derived<LineSeries[]>([
		...(cur
			? [
					{ key: 'terima', label: 'Terima', color: 'var(--viz-3)', values: terimaOf(buckets) },
					...(compare ? [{ key: 'terima0', label: `Terima ${lastName}`, color: 'var(--viz-3)', dash: true, values: terimaOf(prevBuckets).slice(0, buckets.length) }] : [])
				]
			: []),
		{ key: 'jual', label: 'Penjualan', color: 'var(--viz-1)', values: salesOf(sales) },
		...(compare ? [{ key: 'jual0', label: `Penjualan ${lastName}`, color: 'var(--viz-1)', dash: true, values: salesOf(prevSales).slice(0, buckets.length) }] : [])
	]);
	/** selisih = terima − penjualan per titik di keterangan kursor: minus merah, plus biru */
	const selisihColor = (v: number) => (v < 0 ? 'var(--viz-red)' : v > 0 ? 'var(--viz-1)' : 'var(--viz-ink)');
	const minus = (a: number[], b: number[]) => a.map((v, i) => (b[i] === undefined ? undefined : v - b[i]));
	const tipRows = $derived<TipRow[]>(
		cur
			? [
					{ label: 'Selisih', color: selisihColor, values: minus(terimaOf(buckets), salesOf(sales)) },
					...(compare ? [{ label: `Selisih ${lastName}`, color: selisihColor, values: minus(terimaOf(prevBuckets), salesOf(prevSales)) }] : [])
				]
			: []
	);
	const sum = (a: number[]) => a.reduce((t, v) => t + v, 0);
	const totals = $derived.by(() => {
		const jual = { label: 'Penjualan', color: 'var(--viz-1)', now: sum(salesOf(sales)), before: sum(salesOf(prevSales)), delta: true };
		if (!cur) return [jual];
		const masuk = { label: 'Terima', color: 'var(--viz-3)', now: sum(terimaOf(buckets)), before: sum(terimaOf(prevBuckets)), delta: true };
		/** selisih = terima − penjualan: minus merah, selain itu hitam; tanpa persen (bisa minus) */
		const now = masuk.now - jual.now;
		return [masuk, jual, { label: 'Selisih', color: now < 0 ? 'var(--viz-red)' : 'var(--viz-ink)', now, before: masuk.before - jual.before, delta: false }];
	});

	const dShort = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' });
	const dLong = new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
	const dt = (s: string) => new Date(s + 'T00:00:00');
	const labels = $derived(buckets.map((b) => (daily ? String(dt(b.from).getDate()) : dShort.format(dt(b.from)))));
	const titles = $derived(buckets.map((b) => (daily ? dLong.format(dt(b.from)) : `${dShort.format(dt(b.from))} – ${dShort.format(dt(b.to))}`)));
	const segCls = (on: boolean) => `h-8 rounded-[10px] px-3 text-sm font-medium transition ${on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`;
</script>

<section class="card min-w-0 p-4 sm:p-5 xl:col-span-8">
	<div class="mb-3 flex flex-wrap items-start justify-between gap-3">
		<div>
			<h2 class="font-medium">{showTerima ? 'Terima & Penjualan' : 'Penjualan'}{compare ? ` vs ${prevLabel}` : ''}</h2>
			<div class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-500">
				{#each series as s (s.key)}
					<span class="inline-flex items-center gap-1.5"><span class="w-4 border-t-2 {s.dash ? 'border-dashed' : ''}" style="border-color:{s.color}"></span>{s.label}</span>
				{/each}
			</div>
		</div>
		<div class="flex flex-wrap items-center gap-2">
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Pembanding">
				<button type="button" class={segCls(!compare)} aria-pressed={!compare} onclick={() => (compare = false)}>Tanpa perbandingan</button>
				<button type="button" class={segCls(compare)} aria-pressed={compare} onclick={() => (compare = true)}>vs {prevLabel}</button>
			</div>
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Isi grafik terima & penjualan">
				<button type="button" class={segCls(isQty)} aria-pressed={isQty} onclick={() => (measure = 'qty')}>Qty</button>
				<button type="button" class={segCls(!isQty)} aria-pressed={!isQty} onclick={() => (measure = 'nilai')}>Rp</button>
			</div>
		</div>
	</div>
	<MultiLine {series} {tipRows} {labels} {titles} {fmt} height={260} allLabels={daily} showTotal={false} ariaLabel="{showTerima ? 'Terima dan penjualan' : 'Penjualan'} {periodText}{compare ? ` dibanding ${prevPeriodText}` : ''}" />
	<div class="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-stone-100 pt-3 text-xs text-stone-500 dark:border-stone-800">
		{#each totals as t (t.label)}
			<span class="inline-flex flex-wrap items-center gap-x-1.5">
				<span class="font-medium" style="color:{t.color}">{t.label}</span> <b class="font-semibold" style="color:{t.color}" title={full(t.now)}>{fmt(t.now)}</b>
				{#if compare}
					<span title={full(t.before)}>vs {fmt(t.before)}</span>
					{#if t.delta}<Delta value={pctChange(t.now, t.before)} size="xs" />{/if}
				{/if}
			</span>
		{/each}
		{#if error}<span class="text-rose-600 dark:text-rose-400">{error}</span>{:else if showTerima && !cur}<span>Memuat data terima…</span>{/if}
	</div>
	<p class="mt-2 text-[11px] leading-snug text-stone-400">
		Tiap titik = {daily ? 'satu hari' : 'satu minggu'}{compare ? `; garis putus-putus = ${prevPeriodText} (${lastName})` : ''}. {#if showTerima}Terima = nota TERIMA toko, Rp = qty × harga beli{filtered ? '; tidak ikut filter customer & jenis bayar' : ''}.{' '}{/if}Penjualan = nota jual termasuk booking, Rp = qty × harga jual − diskon; retur tidak mengurangi.{#if showTerima}{' '}Selisih = terima − penjualan.{/if}
	</p>
</section>
