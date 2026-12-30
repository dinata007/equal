<script lang="ts" module>
	import type { PetaData } from '#lib/domain/peta.ts';
	/** data peta dimuat sekali per sesi (±180 KB, ikut cache service worker) */
	let geo: Promise<PetaData> | null = null;
	const loadGeo = () => (geo ??= fetch('/geo/indonesia.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error('Peta gagal dimuat')))));
</script>

<script lang="ts">
	/**
	 * Report Customer: peta Indonesia penjualan setahun per provinsi (satu warna, makin gelap makin besar).
	 * Klik provinsi (peta / daftar) → tabel kota, customer & kategori di provinsi itu; klik baris → hanya kota itu.
	 * Provinsi customer = kolom wilayah master customer; bila kosong / tidak dikenali, dari kota (nama provinsi di kolom kota,
	 * atau provinsi kota itu di data peta). Yang tetap tidak dikenali masuk "Tanpa provinsi" di daftar.
	 */
	import { kotaKey, provKey } from '#lib/domain/peta.ts';
	import type { PivotReport } from '#lib/server/toko-report-penjualan.ts';
	import { money, num, short } from '#lib/util/format.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';

	let {
		data,
		loading,
		error,
		year,
		location
	}: { data: PivotReport | null; loading: boolean; error: string; year: number; location: string } = $props();

	/** = FACT_SIZE di toko-report-penjualan.ts: [design, customer, bulan, qty, nilai jual, nilai terima] */
	const STRIDE = 6;

	let peta = $state<PetaData | null>(null);
	let geoError = $state('');
	$effect(() => {
		loadGeo()
			.then((g) => (peta = g))
			.catch((e) => (geoError = e instanceof Error ? e.message : 'Peta gagal dimuat'));
	});

	type Measure = 'amt' | 'qty' | 'cust';
	const MEASURES: { key: Measure; label: string }[] = [
		{ key: 'amt', label: 'Rp' },
		{ key: 'qty', label: 'Qty' },
		{ key: 'cust', label: 'Customer' }
	];
	let measure = $state<Measure>('amt');
	const fmt = $derived(measure === 'amt' ? short : measure === 'qty' ? (v: number) => `${num(v)} pcs` : (v: number) => `${num(v)} customer`);

	type Agg = { amt: number; qty: number; cust: Set<number> };
	/** penjualan satu customer di satu kategori */
	type Sale = { ci: number; kat: string; amt: number; qty: number };
	type City = Agg & { label: string; labels: Map<string, number>; sales: Map<string, Sale> };
	type Prov = Agg & { city: Map<string, City> };
	const val = (a: Agg) => (measure === 'amt' ? a.amt : measure === 'qty' ? a.qty : a.cust.size);
	const add = (a: Agg, ci: number, qty: number, amt: number) => {
		a.qty += qty;
		a.amt += amt;
		a.cust.add(ci);
	};
	/** kunci customer yang provinsinya tidak dikenali */
	const NO_PROV = 'Tanpa provinsi';
	const NO_KOTA = 'Tanpa kota';

	/** rangkuman provinsi → kota → customer per kategori (tiap customer hanya di satu kota) */
	const agg = $derived.by(() => {
		const prov = new Map<string, Prov>();
		if (!data || !peta) return { prov };
		const kotas = data.kotas ?? [];
		const provs = data.provs ?? [];
		// provinsi & kota per customer dihitung sekali
		const memo = new Map<number, { p: Prov; c: City; raw: string }>();
		for (let i = 0; i < data.facts.length; i += STRIDE) {
			const ci = data.facts[i + 1];
			const qty = data.facts[i + 3];
			const amt = data.facts[i + 4];
			let m = memo.get(ci);
			if (!m) {
				const raw = (kotas[ci] ?? '').trim() || NO_KOTA;
				const ck = raw === NO_KOTA ? NO_KOTA : kotaKey(raw) || raw.toUpperCase();
				const pk = provKey(provs[ci] === 'Tanpa propinsi' ? '' : provs[ci]) || (raw === NO_KOTA ? '' : provKey(raw)) || peta.kota[ck]?.[2] || NO_PROV;
				let p = prov.get(pk);
				if (!p) prov.set(pk, (p = { amt: 0, qty: 0, cust: new Set(), city: new Map() }));
				let c = p.city.get(ck);
				if (!c) p.city.set(ck, (c = { amt: 0, qty: 0, cust: new Set(), label: raw, labels: new Map(), sales: new Map() }));
				memo.set(ci, (m = { p, c, raw }));
			}
			add(m.p, ci, qty, amt);
			add(m.c, ci, qty, amt);
			m.c.labels.set(m.raw, (m.c.labels.get(m.raw) ?? 0) + amt);
			const kat = data.designs[data.facts[i]]?.[0] || '-';
			const sk = `${ci}|${kat}`;
			const s = m.c.sales.get(sk);
			if (s) ((s.qty += qty), (s.amt += amt));
			else m.c.sales.set(sk, { ci, kat, qty, amt });
		}
		// nama kota = ejaan dengan penjualan terbesar
		for (const p of prov.values()) for (const c of p.city.values()) c.label = [...c.labels.entries()].sort((x, y) => y[1] - x[1])[0][0];
		return { prov };
	});

	const total = $derived([...agg.prov.values()].reduce((t, a) => t + val(a), 0));
	/** 5 kelas warna provinsi (kuantil provinsi yang ada penjualannya) */
	const TINTS = [18, 34, 52, 74, 100];
	const breaks = $derived.by(() => {
		const vs = [...agg.prov.entries()].filter(([k]) => k !== NO_PROV).map(([, a]) => val(a)).filter((v) => v > 0).sort((a, b) => a - b);
		if (!vs.length) return [] as number[];
		return [1, 2, 3, 4].map((q) => vs[Math.min(vs.length - 1, Math.floor((vs.length * q) / 5))]);
	});
	const classOf = (v: number) => breaks.filter((b) => v > b).length;
	const fillOf = (v: number) => (v > 0 ? `color-mix(in oklab, var(--viz-1) ${TINTS[classOf(v)]}%, var(--viz-surface))` : 'var(--viz-grid)');

	const provList = $derived([...agg.prov.entries()].map(([k, a]) => ({ k, v: val(a) })).filter((p) => p.v > 0).sort((a, b) => b.v - a.v));
	const jmlProv = $derived(provList.filter((p) => p.k !== NO_PROV).length);
	const pct = (v: number) => (total ? `${((v / total) * 100).toLocaleString('id-ID', { maximumFractionDigits: 1 })}%` : '–');
	const title = (s: string) => (s === NO_PROV || s === NO_KOTA ? s : s.toLowerCase().replace(/(^|[\s-])\S/g, (m) => m.toUpperCase()));

	/* ---------------- rincian: provinsi → kota → customer ---------------- */
	let pickProv = $state('');
	let pickCity = $state('');
	let detailEl = $state<HTMLElement>();
	/** pilihan yang tidak ada lagi (mis. ganti tahun) dianggap tidak dipilih */
	const selProv = $derived(pickProv ? agg.prov.get(pickProv) : undefined);
	const selCity = $derived(selProv && pickCity ? selProv.city.get(pickCity) : undefined);
	const showDetail = () => requestAnimationFrame(() => detailEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
	function openProv(name: string) {
		clear();
		if (!agg.prov.has(name)) return;
		// klik provinsi yang sedang dibuka → tutup
		if (selProv && pickProv === name && !selCity) return closeDetail();
		pickProv = name;
		pickCity = '';
		showDetail();
	}
	function openCity(key: string) {
		pickCity = key;
		showDetail();
	}
	const closeDetail = () => ((pickProv = ''), (pickCity = ''));

	/** satu baris = satu customer di satu kategori */
	type DetailRow = { id: string; ck: string; kota: string; customer: string; kat: string; amt: number; qty: number; share: number };
	const detailRows = $derived.by<DetailRow[]>(() => {
		const cities: [string, City][] = selCity ? [[pickCity, selCity]] : [...(selProv?.city.entries() ?? [])];
		const list: DetailRow[] = cities.flatMap(([ck, c]) =>
			[...c.sales.entries()].map(([id, s]) => ({ id, ck, kota: title(c.label), customer: data?.customers[s.ci] ?? '-', kat: s.kat, amt: s.amt, qty: s.qty, share: 0 }))
		);
		const m = measure;
		if (m !== 'cust') {
			const t = list.reduce((s, r) => s + r[m], 0);
			for (const r of list) r.share = t ? (r[m] / t) * 100 : 0;
		}
		return list.filter((r) => r.amt || r.qty);
	});
	const jmlKota = $derived(new Set(detailRows.map((r) => r.ck)).size);
	const detailName = $derived(selCity ? title(selCity.label) : title(pickProv));
	const detailCols = $derived<Col<DetailRow>[]>([
		...(selCity ? [] : [{ key: 'kota', label: 'Kota', value: (r) => r.kota, class: 'font-medium' } satisfies Col<DetailRow>]),
		{ key: 'customer', label: 'Nama Customer', value: (r) => r.customer, class: selCity ? 'font-medium' : '' },
		{ key: 'kat', label: 'Kategori', value: (r) => r.kat },
		{ key: 'qty', label: 'Qty', align: 'right', value: (r) => r.qty, format: num, sum: true, filter: false },
		{ key: 'amt', label: 'Rp', align: 'right', value: (r) => r.amt, format: money, sum: true, filter: false },
		// isi "Customer" tidak punya porsi (tiap baris = 1 customer di 1 kategori)
		...(measure === 'cust' ? [] : [{ key: 'share', label: `Porsi ${MEASURES.find((m) => m.key === measure)!.label}`, align: 'right', value: (r) => r.share, format: (v) => `${Number(v).toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`, filter: false } satisfies Col<DetailRow>])
	]);

	/* ---------------- hover ---------------- */
	let wrap = $state<HTMLElement>();
	let tip = $state<{ x: number; y: number; head: string; lines: string[] } | null>(null);
	let hoverProv = $state('');
	function move(e: PointerEvent, head: string, lines: string[]) {
		const r = wrap!.getBoundingClientRect();
		tip = { x: e.clientX - r.left, y: e.clientY - r.top, head, lines };
	}
	function provTip(e: PointerEvent, name: string) {
		hoverProv = name;
		const a = agg.prov.get(name);
		move(e, title(name), a ? [`${fmt(val(a))} · ${pct(val(a))}`, measure === 'cust' ? '' : `${num(a.cust.size)} customer`, 'Klik untuk rincian kota'].filter(Boolean) : ['Belum ada penjualan']);
	}
	const clear = () => ((tip = null), (hoverProv = ''));
	const segCls = (on: boolean) => `h-8 rounded-[10px] px-3 text-sm font-medium transition ${on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`;
</script>

<section class="card overflow-clip">
	<div class="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div>
			<h2 class="font-semibold">Peta Penjualan Indonesia</h2>
			<p class="text-xs text-stone-500">{location} · Tahun {year} · {num(jmlProv)} provinsi · klik provinsi untuk rincian per kota</p>
		</div>
		<div class="no-print flex items-center gap-2">
			<span class="text-xs text-stone-500">Isi:</span>
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Isi peta">
				{#each MEASURES as m (m.key)}
					<button type="button" class={segCls(measure === m.key)} aria-pressed={measure === m.key} onclick={() => (measure = m.key)}>{m.label}</button>
				{/each}
			</div>
		</div>
	</div>

	{#if error || geoError}
		<div class="p-4 text-sm text-rose-600">{error || geoError}</div>
	{:else if (loading && !data) || !peta}
		<div class="p-8 text-center text-sm text-stone-500">Memuat peta…</div>
	{:else}
		<div class="grid gap-4 p-4 xl:grid-cols-[minmax(0,1fr)_17rem]">
			<!-- peta -->
			<div class="relative min-w-0" bind:this={wrap}>
				<svg viewBox="0 0 {peta.w} {peta.h}" class="block h-auto w-full" role="img" aria-label="Peta penjualan per provinsi, {location} tahun {year}" onpointerleave={clear}>
					{#each peta.prov as [name, d] (name)}
						{@const a = agg.prov.get(name)}
						<!-- keyboard: lewat daftar provinsi di samping -->
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<path
							{d}
							fill={fillOf(a ? val(a) : 0)}
							stroke="var(--viz-surface)"
							stroke-width="0.8"
							stroke-linejoin="round"
							class="transition-opacity {a ? 'cursor-pointer' : ''}"
							opacity={hoverProv && hoverProv !== name ? 0.55 : 1}
							role="presentation"
							onpointermove={(e) => provTip(e, name)}
							onclick={() => openProv(name)}
						/>
					{/each}
					<!-- garis tepi provinsi yang dibuka -->
					{#each peta.prov.filter(([name]) => selProv && name === pickProv) as [name, d] (name)}
						<path {d} fill="none" stroke="var(--viz-2)" stroke-width="2" stroke-linejoin="round" class="pointer-events-none" />
					{/each}
				</svg>
				{#if tip}
					<div
						class="pointer-events-none absolute z-10 w-48 rounded-xl border border-stone-200 bg-white/95 px-3 py-2 text-xs shadow-lg backdrop-blur dark:border-stone-700 dark:bg-stone-900/95 {tip.x > (wrap?.clientWidth ?? 0) / 2 ? '-translate-x-full' : ''}"
						style="left:{tip.x + (tip.x > (wrap?.clientWidth ?? 0) / 2 ? -12 : 12)}px;top:{tip.y + 12}px"
					>
						<p class="font-medium text-stone-900 dark:text-stone-100">{tip.head}</p>
						{#each tip.lines as l (l)}<p class="text-stone-500 tabular-nums">{l}</p>{/each}
					</div>
				{/if}
				<!-- legenda -->
				<div class="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-stone-500">
					<span class="inline-flex items-center gap-1.5">
						Provinsi:
						<span class="inline-flex overflow-hidden rounded-[3px]">
							<span class="h-2.5 w-4" style="background:var(--viz-grid)" title="Belum ada penjualan"></span>
							{#each TINTS as t (t)}<span class="h-2.5 w-4" style="background:color-mix(in oklab, var(--viz-1) {t}%, var(--viz-surface))"></span>{/each}
						</span>
						kecil → besar
					</span>
				</div>
			</div>

			<!-- daftar -->
			<div class="min-w-0 space-y-4 text-sm">
				<div>
					<p class="mb-1.5 text-xs font-medium text-stone-500">Penjualan per provinsi</p>
					<ul class="max-h-80 space-y-0.5 overflow-y-auto">
						{#each provList as p (p.k)}
							{@const on = !!selProv && pickProv === p.k}
							<li>
								<button
									type="button"
									aria-pressed={on}
									class="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left {on ? 'bg-stone-200 font-medium dark:bg-stone-700' : hoverProv === p.k ? 'bg-stone-100 dark:bg-stone-800' : ''}"
									onpointerenter={() => (hoverProv = p.k === NO_PROV ? '' : p.k)}
									onpointerleave={() => (hoverProv = '')}
									onclick={() => openProv(p.k)}
								>
									<span class="size-2.5 shrink-0 rounded-[3px]" style="background:{p.k === NO_PROV ? 'var(--viz-muted)' : fillOf(p.v)}"></span>
									<span class="min-w-0 flex-1 truncate">{title(p.k)}</span>
									<span class="text-xs text-stone-500 tabular-nums">{fmt(p.v)}</span>
									<span class="w-11 text-right text-xs font-medium tabular-nums">{pct(p.v)}</span>
								</button>
							</li>
						{/each}
					</ul>
				</div>
			</div>
		</div>

		{#if selProv}
			<!-- rincian: kota di provinsi, lalu customer di kota -->
			<div class="scroll-my-4 border-t border-stone-100 p-4 dark:border-stone-800" bind:this={detailEl}>
				<div class="mb-2 flex flex-wrap items-center justify-between gap-2">
					<div class="min-w-0">
						<p class="font-medium">{selCity ? `Customer di ${detailName}, ${title(pickProv)}` : `Kota di ${detailName}`}</p>
						<p class="text-xs text-stone-500">
							{#if !selCity}{num(jmlKota)} kota ·{' '}{/if}{num((selCity ?? selProv).cust.size)} customer · {num((selCity ?? selProv).qty)} pcs · Rp {money((selCity ?? selProv).amt)}{selCity ? '' : ' · klik baris untuk melihat kota itu saja'}
						</p>
					</div>
					<div class="no-print flex gap-1">
						{#if selCity}<button type="button" class="btn btn-ghost btn-sm" onclick={() => (pickCity = '')}>← Kota di {title(pickProv)}</button>{/if}
						<button type="button" class="btn btn-ghost btn-sm" onclick={closeDetail}>Tutup</button>
					</div>
				</div>
				<div class="overflow-clip rounded-xl border border-stone-100 dark:border-stone-800">
					{#key `${pickProv}|${selCity ? pickCity : ''}|${measure}`}
						<DataTable
							id="report-customer:peta-{selCity ? 'customer' : 'kota'}"
							rows={detailRows}
							columns={detailCols}
							freeze={1}
							selectable={false}
							smallText
							rowKey={(r) => r.id}
							initialSort={{ key: measure === 'cust' ? 'amt' : measure, dir: -1 }}
							searchPlaceholder={selCity ? 'Cari customer / kategori…' : 'Cari kota / customer / kategori…'}
							exportName="Penjualan {detailName} per {selCity ? 'Customer' : 'Kota'} {location} {year}"
							empty="Tidak ada penjualan"
							pageSize={10}
							onrow={selCity ? undefined : (r) => openCity(r.ck)}
						/>
					{/key}
				</div>
			</div>
		{/if}
	{/if}
</section>
<p class="no-print mt-2 text-xs text-stone-400">
	Penjualan setahun (nota JUAL, tanpa nota batal) menurut alamat customer di master customer. Provinsi dari kolom wilayah; bila kosong, dari kota. Kalimantan Utara digabung ke Kalimantan Timur dan
	provinsi pemekaran Papua ke Papua / Papua Barat (batas lama); yang tidak dikenali masuk "Tanpa provinsi" di daftar.
	Klik provinsi (di peta atau daftar) untuk penjualan per kota, customer & kategori, lalu klik baris untuk melihat kota itu saja. Batas provinsi: Natural Earth. Data kota: GeoNames (CC BY 4.0).
</p>
