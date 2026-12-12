<script lang="ts">
	/**
	 * Kartu Analisa Persiapan Produksi (Dashboard, di bawah Produk Terlaris): dari penjualan periode yang dipilih
	 * dan stok toko akhir periode, per kategori / bahan / warna / size / jenis / aplikasi / supplier / model.
	 * Kebutuhan 30 hari = rata-rata terjual per hari × 30 + cadangan 10%; saran produksi = kebutuhan − stok.
	 */
	import { Factory, TrendingDown, TrendingUp, TriangleAlert } from '@lucide/svelte';
	import type { CrossRow, DimRow, ProduksiData } from '#lib/server/produksi.ts';
	import { date as fdate, num } from '#lib/util/format.ts';

	/** data dimuat Dashboard (loadProduksi) dan dipakai bersama daftar produk terlaris / tidak terlaris */
	let {
		data,
		loading = false,
		error = '',
		from,
		to,
		prevLabel,
		periodText
	}: { data: ProduksiData | null; loading?: boolean; error?: string; from: string; to: string; prevLabel: string; periodText: string } = $props();

	const HORIZON = 30;
	const BUFFER = 1.1;

	const nDays = $derived(Math.round((+new Date(to + 'T00:00:00') - +new Date(from + 'T00:00:00')) / 864e5) + 1);

	type Item = { id: string; kat?: string; name: string; sold: number; prev: number; stock: number; order: number; share: number; growth: number | null; cover: number | null; need: number; saran: number };
	function items(rows: DimRow[]): Item[] {
		const total = rows.reduce((t, r) => t + r[2], 0);
		return rows.map(([id, name, sold, prev, , stock, order]) => {
			const daily = sold / nDays;
			const need = Math.ceil(daily * HORIZON * BUFFER);
			return {
				id,
				name,
				sold,
				prev,
				stock,
				order,
				share: total ? (sold / total) * 100 : 0,
				growth: prev > 0 ? ((sold - prev) / prev) * 100 : null,
				cover: daily > 0 ? Math.max(0, stock) / daily : null,
				need,
				saran: Math.max(0, need - Math.max(0, stock))
			};
		});
	}

	/** tab tabel rincian; kolom Kategori selalu tampil di depan */
	const TABS = [
		{ k: 'bahan', l: 'Bahan' },
		{ k: 'warna', l: 'Warna' },
		{ k: 'size', l: 'Size' },
		{ k: 'jenis', l: 'Jenis' },
		{ k: 'aplikasi', l: 'Aplikasi' },
		{ k: 'supplier', l: 'Supplier' },
		{ k: 'model', l: 'Model' }
	] as const;
	type Tab = (typeof TABS)[number]['k'];
	let tab = $state<Tab>('bahan');
	let showAll = $state(false);

	/** per atribut (termasuk kategori), untuk ringkasan */
	const DIMS = ['kategori', ...TABS.map((t) => t.k)] as const;
	const dims = $derived(data ? (Object.fromEntries(DIMS.map((k) => [k, items(data!.dims[k])])) as Record<(typeof DIMS)[number], Item[]>) : null);
	/** tabel: per kategori × atribut tab terpilih */
	const crossItems = (rows: CrossRow[]): Item[] => items(rows.map((r) => r.slice(1) as DimRow)).map((x, i) => ({ ...x, id: `${rows[i][0]}|${x.id}`, kat: rows[i][0] }));
	const rows = $derived.by(() => {
		if (!data || !dims) return [];
		const list = crossItems(data.cross?.[tab] ?? []);
		// size: per kategori lalu urutan ukuran; lainnya: saran produksi terbesar, lalu paling laku
		if (tab === 'size') list.sort((a, b) => (a.kat ?? '').localeCompare(b.kat ?? '') || a.order - b.order || a.name.localeCompare(b.name));
		else list.sort((a, b) => b.saran - a.saran || b.sold - a.sold);
		return list;
	});
	const visible = $derived(showAll ? rows : rows.slice(0, 10));

	const pct = (v: number) => `${num(Math.round(v * 10) / 10)}%`;
	const top = (xs: Item[], n = 3) => xs.filter((x) => x.saran > 0).sort((a, b) => b.saran - a.saran).slice(0, n);
	const names = (xs: Item[]) => xs.map((x) => `${x.name} (±${num(x.saran)})`).join(', ');

	type Point = { tone: 'up' | 'down' | 'info' | 'warn'; lead: string; text: string };
	const summary = $derived.by<Point[]>(() => {
		const out: Point[] = [];
		if (!dims) return out;
		const kat = dims.kategori;
		const sold = kat.reduce((t, x) => t + x.sold, 0);
		const stock = kat.reduce((t, x) => t + Math.max(0, x.stock), 0);
		const need = kat.reduce((t, x) => t + x.need, 0);
		const saran = kat.reduce((t, x) => t + x.saran, 0);
		if (!sold) return [{ tone: 'warn', lead: 'Belum ada penjualan', text: `pada ${periodText}, jadi kebutuhan produksi belum bisa dihitung.` }];
		out.push({
			tone: 'info',
			lead: `Perkiraan kebutuhan ${HORIZON} hari: ${num(need)} pcs`,
			text: `— stok ${num(stock)} pcs, saran produksi ±${num(saran)} pcs (dari rata-rata ${num(Math.round((sold / nDays) * 10) / 10)} pcs terjual per hari + cadangan 10%).`
		});
		const k = top(kat);
		if (k.length) out.push({ tone: 'up', lead: 'Prioritas kategori:', text: names(k) + '.' });
		const b = top(dims.bahan);
		if (b.length) out.push({ tone: 'up', lead: 'Siapkan bahan:', text: names(b) + '.' });
		const w = top(dims.warna);
		if (w.length) out.push({ tone: 'up', lead: 'Warna paling dibutuhkan:', text: names(w) + '.' });
		const sp = top(dims.supplier);
		if (sp.length) out.push({ tone: 'up', lead: 'Hubungi supplier:', text: names(sp) + '.' });
		const sz = [...dims.size].filter((x) => x.sold > 0).sort((a, c) => a.order - c.order);
		if (sz.length > 1) out.push({ tone: 'info', lead: 'Rasio size untuk produksi:', text: sz.filter((x) => x.share >= 1).map((x) => `${x.name} ${pct(x.share)}`).join(' · ') + '.' });
		const habis = dims.model.filter((x) => x.sold > 0 && x.stock <= 0);
		if (habis.length)
			out.push({
				tone: 'warn',
				lead: `${num(habis.length)} model terlaris stoknya habis:`,
				text: habis.slice(0, 4).map((x) => x.name).join(', ') + (habis.length > 4 ? `, +${habis.length - 4} lagi` : '') + ' — layak diproduksi ulang.'
			});
		const naik = [...kat, ...dims.bahan].filter((x) => x.growth != null && x.growth >= 30 && x.share >= 5).sort((a, c) => c.growth! - a.growth!).slice(0, 3);
		if (naik.length) out.push({ tone: 'up', lead: 'Permintaan naik:', text: naik.map((x) => `${x.name} (+${pct(x.growth!)})`).join(', ') + ` vs ${prevLabel.toLowerCase()}.` });
		const tahan = [...kat, ...dims.bahan, ...dims.warna].filter((x) => x.cover != null && x.cover > 90 && x.stock > 0).sort((a, c) => c.stock - a.stock).slice(0, 3);
		const mati = kat.filter((x) => x.sold <= 0 && x.stock > 0).sort((a, c) => c.stock - a.stock);
		if (tahan.length || mati.length)
			out.push({
				tone: 'down',
				lead: 'Tahan produksi:',
				text: [...tahan.map((x) => `${x.name} (stok ±${num(Math.round(x.cover!))} hari)`), ...mati.slice(0, 2).map((x) => `${x.name} (tidak terjual)`)].join(', ') + '.'
			});
		return out;
	});
</script>

<section class="card min-w-0 p-4 sm:p-5 xl:col-span-12">
	<div class="mb-3 flex flex-wrap items-start justify-between gap-3">
		<div class="min-w-0">
			<h2 class="flex items-center gap-1.5 font-medium"><Factory class="size-4 text-brand-500" /> Analisa Persiapan Produksi</h2>
			<p class="mt-0.5 text-xs text-stone-500">
				Kebutuhan {HORIZON} hari ke depan · dari penjualan {periodText}{data?.stockReady ? ` & stok toko per ${fdate(data.stockDate)}` : ''} · toko EQUALTREV
			</p>
		</div>
		{#if loading && data}<span class="text-xs text-stone-400">Memperbarui…</span>{/if}
	</div>

	{#if error}
		<p class="py-6 text-center text-sm text-rose-600 dark:text-rose-400">{error}</p>
	{:else if !data}
		<p class="py-10 text-center text-sm text-stone-400">Menghitung kebutuhan produksi…</p>
	{:else}
		{#if !data.stockReady}
			<p class="mb-3 flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
				<TriangleAlert class="size-4 shrink-0" /> Saldo awal stok bulan ini belum ada, jadi stok dianggap 0 dan saran produksi bisa terlalu besar.
			</p>
		{/if}

		<!-- ringkasan -->
		<ul class="mb-4 grid gap-x-8 gap-y-2 text-sm leading-snug lg:grid-cols-2">
			{#each summary as s (s.lead)}
				<li class="flex gap-2.5">
					<span class="mt-1.5 size-1.5 shrink-0 rounded-full {s.tone === 'up' ? 'bg-emerald-500' : s.tone === 'down' ? 'bg-rose-500' : s.tone === 'warn' ? 'bg-amber-500' : 'bg-stone-300 dark:bg-stone-600'}" aria-hidden="true"></span>
					<p class="text-stone-600 dark:text-stone-300"><b class="font-medium text-stone-900 dark:text-stone-100">{s.lead}</b> {s.text}</p>
				</li>
			{/each}
		</ul>

		<!-- rincian per atribut -->
		<div class="scroll-tabs -mx-1 mb-3 flex gap-1 overflow-x-auto px-1" role="tablist" aria-label="Rincian per atribut produk">
			{#each TABS as t (t.k)}
				<button
					type="button"
					role="tab"
					aria-selected={tab === t.k}
					class="shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition {tab === t.k ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900' : 'bg-stone-100 text-stone-600 hover:text-stone-900 dark:bg-stone-800 dark:text-stone-300 dark:hover:text-stone-100'}"
					onclick={() => ((tab = t.k), (showAll = false))}>{t.l}</button
				>
			{/each}
		</div>

		<div class="overflow-x-auto">
			<table class="table-erp min-w-[760px]">
				<thead>
					<tr>
						<th>Kategori</th>
						<th>{TABS.find((t) => t.k === tab)?.l}</th>
						<th class="text-right">Terjual</th>
						<th class="text-right">Tren</th>
						<th class="text-right">Stok</th>
						<th class="text-right">Cukup</th>
						<th class="text-right">Saran produksi</th>
					</tr>
				</thead>
				<tbody>
					{#each visible as x (x.id)}
						<tr>
							<td class="max-w-40 truncate text-stone-500 dark:text-stone-400" title={x.kat}>{x.kat}</td>
							<td class="max-w-56 truncate font-medium" title={x.name}>{x.name}</td>
							<td class="num whitespace-nowrap">{num(x.sold)} <span class="text-xs text-stone-400">{pct(x.share)}</span></td>
							<td class="num whitespace-nowrap">
								{#if x.growth == null}<span class="text-stone-300 dark:text-stone-600">—</span>
								{:else}<span class="inline-flex items-center gap-0.5 {x.growth >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">
										{#if x.growth >= 0}<TrendingUp class="size-3" />{:else}<TrendingDown class="size-3" />{/if}{pct(Math.abs(x.growth))}
									</span>{/if}
							</td>
							<td class="num {x.stock < 0 ? 'text-rose-600 dark:text-rose-400' : ''}">{num(x.stock)}</td>
							<td class="num whitespace-nowrap">
								{#if x.cover == null}<span class="text-stone-300 dark:text-stone-600">—</span>
								{:else}<span class={x.cover < 14 ? 'font-medium text-rose-600 dark:text-rose-400' : x.cover > 90 ? 'text-amber-600 dark:text-amber-400' : ''}>±{num(Math.round(x.cover))} hari</span>{/if}
							</td>
							<td class="num">
								{#if x.saran > 0}<span class="font-semibold text-stone-900 dark:text-stone-100">{num(x.saran)} pcs</span>{:else}<span class="text-xs text-stone-400">cukup</span>{/if}
							</td>
						</tr>
					{:else}
						<tr><td colspan="7" class="py-6 text-center text-stone-400">Belum ada data</td></tr>
					{/each}
				</tbody>
			</table>
		</div>
		<div class="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400">
			<span>Terjual = qty terjual periode ini (persen = porsi). Tren = vs {prevLabel.toLowerCase()}. Stok = stok toko akhir periode. Cukup = stok ÷ rata-rata terjual per hari (hari). Saran produksi = rata-rata terjual per hari × {HORIZON} + cadangan 10% − stok.{tab === 'model' ? ' Model: 30 terlaris.' : ''}</span>
			{#if rows.length > 10}<button type="button" class="btn btn-ghost btn-sm" onclick={() => (showAll = !showAll)}>{showAll ? 'Tampilkan 10 teratas' : `Tampilkan semua (${num(rows.length)})`}</button>{/if}
		</div>
	{/if}
</section>
