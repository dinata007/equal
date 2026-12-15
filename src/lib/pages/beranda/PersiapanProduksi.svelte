<script lang="ts">
	/**
	 * Kartu Analisa Persiapan Produksi (Dashboard, di bawah Produk Terlaris): dari penjualan periode yang dipilih
	 * dan stok toko akhir periode. Rincian berupa pivot: baris dirangkum menurut atribut yang dipilih (kategori, department,
	 * nama pendek department, bahan, warna, size, jenis, aplikasi, gender, supplier, model), boleh lebih dari satu.
	 * Kebutuhan 30 hari = rata-rata terjual per hari × 30 + cadangan 10%; saran produksi = kebutuhan − stok.
	 */
	import { Factory, TrendingDown, TrendingUp, TriangleAlert } from '@lucide/svelte';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';
	import type { Dimension, DimRow, ProduksiData } from '#lib/server/produksi.ts';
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

	/** atribut untuk ringkasan (dari data.dims server) */
	const DIMS = ['kategori', 'dept', 'deptShort', 'bahan', 'warna', 'size', 'supplier', 'model'] as const;
	const dims = $derived(data ? (Object.fromEntries(DIMS.map((k) => [k, items(data!.dims[k] ?? [])])) as Record<(typeof DIMS)[number], Item[]>) : null);

	/* ---------------- pivot rincian (seperti pivot Report Penjualan) ---------------- */
	const BARIS: { k: Dimension; l: string }[] = [
		{ k: 'kategori', l: 'Kategori' },
		{ k: 'dept', l: 'Department' },
		{ k: 'deptShort', l: 'Nama Pendek Dept' },
		{ k: 'bahan', l: 'Bahan' },
		{ k: 'warna', l: 'Warna' },
		{ k: 'size', l: 'Size' },
		{ k: 'jenis', l: 'Jenis' },
		{ k: 'aplikasi', l: 'Aplikasi' },
		{ k: 'gender', l: 'Gender' },
		{ k: 'supplier', l: 'Supplier' },
		{ k: 'model', l: 'Model' }
	];
	let active = $state<Partial<Record<Dimension, boolean>>>({ kategori: true, dept: true });
	const baris = $derived(BARIS.filter((b) => active[b.k]));
	const barisKey = $derived(baris.map((b) => b.k).join(','));
	function toggle(k: Dimension) {
		// minimal satu kolom baris tetap aktif
		if (active[k] && baris.length === 1) return;
		active[k] = !active[k];
	}

	type PivotRow = Item & { labels: string[] };
	/** rangkum data per artikel menurut kolom baris yang aktif; saran produksi dihitung per baris hasil rangkuman */
	const rows = $derived.by<PivotRow[]>(() => {
		const pv = data?.pivot;
		if (!pv) return [];
		const stride = pv.keys.length + 4;
		const use = baris.map((b) => [b.k, pv.keys.indexOf(b.k)] as const).filter(([, j]) => j >= 0);
		const groups = new Map<string, { labels: string[]; row: DimRow }>();
		for (let i = 0; i < pv.facts.length; i += stride) {
			const labels = use.map(([k, j]) => pv.names[k][pv.facts[i + j]] ?? '-');
			const key = labels.join('\x1f');
			let g = groups.get(key);
			if (!g) groups.set(key, (g = { labels, row: [key, labels.join(' › '), 0, 0, 0, 0, 0] }));
			const f = i + pv.keys.length;
			g.row[2] += pv.facts[f];
			g.row[3] += pv.facts[f + 1];
			g.row[4] += pv.facts[f + 2];
			g.row[5] += pv.facts[f + 3];
		}
		const list = [...groups.values()];
		return items(list.map((g) => g.row)).map((x, i) => ({ ...x, labels: list[i].labels }));
	});
	const totalSaran = $derived(rows.reduce((t, x) => t + x.saran, 0));
	/** kolom: atribut baris aktif lalu angka; tiap kolom bisa difilter & diurutkan (DataTable) */
	const columns = $derived<Col<PivotRow>[]>([
		...baris.map((b, i): Col<PivotRow> => ({ key: b.k, label: b.l, value: (x) => x.labels[i], class: i === baris.length - 1 ? 'font-medium' : undefined })),
		{ key: 'sold', label: 'Terjual', align: 'right', value: (x) => x.sold, format: num, sum: true },
		{ key: 'share', label: 'Porsi', align: 'right', value: (x) => x.share, format: (v) => pct(v) },
		{ key: 'growth', label: 'Tren', align: 'right', value: (x) => x.growth ?? '', cell: growthCell },
		{ key: 'stock', label: 'Stok', align: 'right', value: (x) => x.stock, format: num, sum: true },
		{ key: 'cover', label: 'Cukup (hari)', align: 'right', value: (x) => (x.cover == null ? '' : Math.round(x.cover)), cell: coverCell },
		{ key: 'saran', label: 'Saran produksi', align: 'right', value: (x) => x.saran, cell: saranCell, sum: true, class: 'font-semibold' }
	]);
	const segCls = (on: boolean) => `h-8 rounded-[10px] px-3 text-sm font-medium transition ${on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`;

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
		const dp = top(dims.dept);
		if (dp.length) out.push({ tone: 'up', lead: 'Prioritas department:', text: names(dp) + '.' });
		const dn = top(dims.deptShort.filter((x) => !x.name.endsWith('› -')));
		if (dn.length) out.push({ tone: 'up', lead: 'Prioritas nama pendek dept:', text: names(dn) + '.' });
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
		const naik = [...kat, ...dims.dept, ...dims.bahan].filter((x) => x.growth != null && x.growth >= 30 && x.share >= 5).sort((a, c) => c.growth! - a.growth!).slice(0, 3);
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

{#snippet growthCell(x: PivotRow)}
	{#if x.growth == null}<span class="text-stone-300 dark:text-stone-600">—</span>
	{:else}<span class="inline-flex items-center gap-0.5 {x.growth >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">
			{#if x.growth >= 0}<TrendingUp class="size-3" />{:else}<TrendingDown class="size-3" />{/if}{pct(Math.abs(x.growth))}
		</span>{/if}
{/snippet}
{#snippet coverCell(x: PivotRow)}
	{#if x.cover == null}<span class="text-stone-300 dark:text-stone-600">—</span>
	{:else}<span class={x.cover < 14 ? 'font-medium text-rose-600 dark:text-rose-400' : x.cover > 90 ? 'text-amber-600 dark:text-amber-400' : ''}>±{num(Math.round(x.cover))}</span>{/if}
{/snippet}
{#snippet saranCell(x: PivotRow)}
	{#if x.saran > 0}<span class="font-semibold text-stone-900 dark:text-stone-100">{num(x.saran)} pcs</span>{:else}<span class="text-xs text-stone-400">cukup</span>{/if}
{/snippet}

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

		<!-- rincian: pivot -->
		<div class="-mx-4 border-t border-stone-100 sm:-mx-5 dark:border-stone-800">
			<div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
				<div>
					<h3 class="text-sm font-semibold">Pivot Saran Produksi</h3>
					<p class="text-xs text-stone-500">{num(rows.length)} baris · saran produksi ±{num(totalSaran)} pcs</p>
				</div>
				<div class="no-print flex flex-wrap items-center gap-2">
					<span class="text-xs text-stone-500">Baris:</span>
					<div class="inline-flex flex-wrap rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Kolom baris pivot">
						{#each BARIS as b (b.k)}
							<button type="button" class={segCls(!!active[b.k])} aria-pressed={!!active[b.k]} onclick={() => toggle(b.k)}>{b.l}</button>
						{/each}
					</div>
				</div>
			</div>
			<!-- kolom berubah saat pilihan baris berubah → tabel dibuat ulang -->
			{#key barisKey}
				<DataTable
					id="dashboard:persiapan-produksi:{barisKey}"
					{rows}
					{columns}
					freeze={baris.length}
					selectable={false}
					rowKey={(x) => x.id}
					initialSort={{ key: 'saran', dir: -1 }}
					pageSize={10}
					searchPlaceholder="Cari {baris.map((b) => b.l.toLowerCase()).join(', ')}…"
					exportName="Persiapan Produksi per {baris.map((b) => b.l).join(' + ')} {periodText}"
					empty="Belum ada data"
				/>
			{/key}
		</div>
		<p class="mt-2 text-[11px] leading-snug text-stone-400">
			Klik tombol Baris untuk merangkum per kolom yang dipilih (boleh lebih dari satu); filter per kolom ada di judul tabel. Terjual = qty terjual periode ini; Porsi = bagian dari total terjual. Tren = vs {prevLabel.toLowerCase()}. Stok = stok toko akhir periode. Cukup = stok ÷ rata-rata terjual per hari (hari). Saran produksi = rata-rata terjual per hari × {HORIZON} + cadangan 10% − stok, dihitung per baris; "cukup" = tidak perlu produksi.
		</p>
	{/if}
</section>
