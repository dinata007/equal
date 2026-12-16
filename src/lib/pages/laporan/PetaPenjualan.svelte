<script lang="ts" module>
	import type { PetaData } from '#lib/domain/peta.ts';
	/** data peta dimuat sekali per sesi (±180 KB, ikut cache service worker) */
	let geo: Promise<PetaData> | null = null;
	const loadGeo = () => (geo ??= fetch('/geo/indonesia.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error('Peta gagal dimuat')))));
</script>

<script lang="ts">
	/**
	 * Report Customer: peta Indonesia penjualan setahun. Provinsi diwarnai menurut penjualan (satu warna, makin gelap makin besar),
	 * kota digambar sebagai lingkaran sebesar penjualannya. Provinsi customer = kolom wilayah master customer; bila kosong / tidak dikenali,
	 * dari kota (nama provinsi di kolom kota, atau provinsi kota itu di data peta). Kota tanpa koordinat & "Tanpa kota" ditampilkan di daftar.
	 * Klik kota → `onkota` (Report Customer membuka rincian kota itu di kartu Penjualan per Kota).
	 */
	import { kotaKey, provKey } from '#lib/domain/peta.ts';
	import type { PivotReport } from '#lib/server/toko-report-penjualan.ts';
	import { num, short } from '#lib/util/format.ts';

	let {
		data,
		loading,
		error,
		year,
		location,
		onkota
	}: { data: PivotReport | null; loading: boolean; error: string; year: number; location: string; onkota?: (kota: string) => void } = $props();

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
	const val = (a: Agg) => (measure === 'amt' ? a.amt : measure === 'qty' ? a.qty : a.cust.size);
	const add = (m: Map<string, Agg>, k: string, ci: number, qty: number, amt: number) => {
		let a = m.get(k);
		if (!a) m.set(k, (a = { amt: 0, qty: 0, cust: new Set() }));
		a.qty += qty;
		a.amt += amt;
		a.cust.add(ci);
		return a;
	};

	/** rangkuman per provinsi, per kota berkoordinat, & yang tidak terpetakan */
	const agg = $derived.by(() => {
		const prov = new Map<string, Agg>();
		const city = new Map<string, Agg & { label: string; labels: Map<string, number> }>();
		const lost = new Map<string, Agg>();
		const noProv: Agg = { amt: 0, qty: 0, cust: new Set() };
		if (!data || !peta) return { prov, city, lost, noProv };
		const kotas = data.kotas ?? [];
		const provs = data.provs ?? [];
		// kunci per customer dihitung sekali
		const memo = new Map<number, { ck: string; raw: string; pk: string; hit: boolean }>();
		for (let i = 0; i < data.facts.length; i += STRIDE) {
			const ci = data.facts[i + 1];
			const qty = data.facts[i + 3];
			const amt = data.facts[i + 4];
			let c = memo.get(ci);
			if (!c) {
				const raw = (kotas[ci] ?? '').trim();
				const ck = raw && raw !== 'Tanpa kota' ? kotaKey(raw) : '';
				const hit = !!ck && !!peta.kota[ck];
				const pk = provKey(provs[ci] === 'Tanpa propinsi' ? '' : provs[ci]) || provKey(raw) || (hit ? peta.kota[ck][2] : '');
				memo.set(ci, (c = { ck, raw: raw || 'Tanpa kota', pk, hit }));
			}
			if (c.pk) add(prov, c.pk, ci, qty, amt);
			else {
				noProv.qty += qty;
				noProv.amt += amt;
				noProv.cust.add(ci);
			}
			if (c.hit) {
				let a = city.get(c.ck);
				if (!a) city.set(c.ck, (a = { amt: 0, qty: 0, cust: new Set(), label: c.raw, labels: new Map() }));
				a.qty += qty;
				a.amt += amt;
				a.cust.add(ci);
				a.labels.set(c.raw, (a.labels.get(c.raw) ?? 0) + amt);
			} else add(lost, c.ck ? c.raw.toUpperCase() : 'Tanpa kota', ci, qty, amt);
		}
		// label kota = ejaan dengan penjualan terbesar (dipakai untuk membuka rincian di kartu Penjualan per Kota)
		for (const a of city.values()) a.label = [...a.labels.entries()].sort((x, y) => y[1] - x[1])[0][0];
		return { prov, city, lost, noProv };
	});

	const total = $derived.by(() => {
		let t = 0;
		for (const a of agg.prov.values()) t += val(a);
		return t + val(agg.noProv);
	});
	/** 5 kelas warna provinsi (kuantil provinsi yang ada penjualannya) */
	const TINTS = [18, 34, 52, 74, 100];
	const breaks = $derived.by(() => {
		const vs = [...agg.prov.values()].map(val).filter((v) => v > 0).sort((a, b) => a - b);
		if (!vs.length) return [] as number[];
		return [1, 2, 3, 4].map((q) => vs[Math.min(vs.length - 1, Math.floor((vs.length * q) / 5))]);
	});
	const classOf = (v: number) => breaks.filter((b) => v > b).length;
	const fillOf = (v: number) => (v > 0 ? `color-mix(in oklab, var(--viz-1) ${TINTS[classOf(v)]}%, var(--viz-surface))` : 'var(--viz-grid)');

	type Bubble = { key: string; label: string; x: number; y: number; r: number; v: number; prov: string; cust: number };
	const R_MAX = 22;
	const bubbles = $derived.by<Bubble[]>(() => {
		if (!peta) return [];
		const list = [...agg.city.entries()].map(([k, a]) => ({ k, a, v: val(a) })).filter((b) => b.v > 0);
		const max = Math.max(1, ...list.map((b) => b.v));
		return list
			.map(({ k, a, v }) => ({ key: k, label: a.label, x: peta!.kota[k][0], y: peta!.kota[k][1], r: Math.max(2.2, Math.sqrt(v / max) * R_MAX), v, prov: peta!.kota[k][2], cust: a.cust.size }))
			.sort((a, b) => b.r - a.r);
	});
	const topProv = $derived([...agg.prov.entries()].map(([k, a]) => ({ k, v: val(a) })).filter((p) => p.v > 0).sort((a, b) => b.v - a.v));
	const lostList = $derived([...agg.lost.entries()].map(([k, a]) => ({ k, v: val(a), cust: a.cust.size })).filter((p) => p.v > 0).sort((a, b) => b.v - a.v));
	const lostTotal = $derived(lostList.reduce((t, x) => t + x.v, 0));
	const pct = (v: number) => (total ? `${((v / total) * 100).toLocaleString('id-ID', { maximumFractionDigits: 1 })}%` : '–');
	const title = (s: string) => s.toLowerCase().replace(/(^|[\s-])\S/g, (m) => m.toUpperCase());

	/* ---------------- hover ---------------- */
	let wrap = $state<HTMLElement>();
	let tip = $state<{ x: number; y: number; head: string; lines: string[] } | null>(null);
	let hoverProv = $state('');
	let hoverCity = $state('');
	function move(e: PointerEvent, head: string, lines: string[]) {
		const r = wrap!.getBoundingClientRect();
		tip = { x: e.clientX - r.left, y: e.clientY - r.top, head, lines };
	}
	function provTip(e: PointerEvent, name: string) {
		hoverProv = name;
		const a = agg.prov.get(name);
		move(e, title(name), a ? [`${fmt(val(a))} · ${pct(val(a))}`, measure === 'cust' ? '' : `${num(a.cust.size)} customer`].filter(Boolean) : ['Belum ada penjualan']);
	}
	function cityTip(e: PointerEvent, b: Bubble) {
		hoverCity = b.key;
		move(e, title(b.label), [title(b.prov), `${fmt(b.v)} · ${pct(b.v)}`, measure === 'cust' ? '' : `${num(b.cust)} customer`, onkota ? 'Klik untuk rincian kota' : ''].filter(Boolean));
	}
	const clear = () => ((tip = null), (hoverProv = ''), (hoverCity = ''));
	const segCls = (on: boolean) => `h-8 rounded-[10px] px-3 text-sm font-medium transition ${on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`;
</script>

<section class="card overflow-clip">
	<div class="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div>
			<h2 class="font-semibold">Peta Penjualan Indonesia</h2>
			<p class="text-xs text-stone-500">{location} · Tahun {year} · {num(topProv.length)} provinsi · {num(bubbles.length)} kota di peta</p>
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
				<svg viewBox="0 0 {peta.w} {peta.h}" class="block h-auto w-full" role="img" aria-label="Peta penjualan per provinsi dan kota, {location} tahun {year}" onpointerleave={clear}>
					{#each peta.prov as [name, d] (name)}
						{@const a = agg.prov.get(name)}
						<path
							{d}
							fill={fillOf(a ? val(a) : 0)}
							stroke="var(--viz-surface)"
							stroke-width="0.8"
							stroke-linejoin="round"
							class="transition-opacity"
							opacity={hoverProv && hoverProv !== name && !hoverCity ? 0.55 : 1}
							role="presentation"
							onpointermove={(e) => !hoverCity && provTip(e, name)}
						/>
					{/each}
					{#each bubbles as b (b.key)}
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<circle
							cx={b.x}
							cy={b.y}
							r={b.r}
							fill="var(--viz-2)"
							fill-opacity={hoverCity && hoverCity !== b.key ? 0.35 : 0.85}
							stroke="var(--viz-surface)"
							stroke-width="1.2"
							class={onkota ? 'cursor-pointer' : ''}
							role={onkota ? 'button' : 'presentation'}
							aria-label="{b.label} {fmt(b.v)}"
							onpointermove={(e) => cityTip(e, b)}
							onpointerleave={() => ((hoverCity = ''), (tip = null))}
							onclick={() => onkota?.(b.label)}
						/>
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
					<span class="inline-flex items-center gap-1.5">
						<span class="size-2.5 rounded-full" style="background:var(--viz-2)"></span><span class="size-3.5 rounded-full" style="background:var(--viz-2)"></span>
						Kota: lingkaran sebesar {measure === 'cust' ? 'jumlah customer' : 'penjualan'}
					</span>
				</div>
			</div>

			<!-- daftar -->
			<div class="min-w-0 space-y-4 text-sm">
				<div>
					<p class="mb-1.5 text-xs font-medium text-stone-500">Provinsi teratas</p>
					<ul class="space-y-0.5">
						{#each topProv.slice(0, 8) as p (p.k)}
							<li
								class="flex items-center gap-2 rounded-lg px-1.5 py-1 {hoverProv === p.k ? 'bg-stone-100 dark:bg-stone-800' : ''}"
								onpointerenter={() => (hoverProv = p.k)}
								onpointerleave={() => (hoverProv = '')}
							>
								<span class="size-2.5 shrink-0 rounded-[3px]" style="background:{fillOf(p.v)}"></span>
								<span class="min-w-0 flex-1 truncate">{title(p.k)}</span>
								<span class="text-xs text-stone-400 tabular-nums">{fmt(p.v)}</span>
								<span class="w-11 text-right text-xs font-medium tabular-nums">{pct(p.v)}</span>
							</li>
						{/each}
					</ul>
				</div>
				{#if lostTotal || val(agg.noProv)}
					<div class="rounded-xl bg-stone-50 p-3 dark:bg-stone-800/50">
						<p class="text-xs font-medium text-stone-500">Tidak ada di peta kota</p>
						<p class="mt-0.5 font-semibold tabular-nums">{fmt(lostTotal)} <span class="text-xs font-normal text-stone-400">{pct(lostTotal)}</span></p>
						<ul class="mt-1.5 max-h-40 space-y-0.5 overflow-y-auto text-xs">
							{#each lostList as x (x.k)}
								<li class="flex justify-between gap-2"><span class="truncate text-stone-600 dark:text-stone-300">{x.k === 'Tanpa kota' ? x.k : title(x.k)}</span><span class="text-stone-400 tabular-nums">{fmt(x.v)}</span></li>
							{/each}
						</ul>
						{#if val(agg.noProv)}<p class="mt-2 text-[11px] text-stone-400">Tanpa provinsi juga: {fmt(val(agg.noProv))} ({pct(val(agg.noProv))}) tidak ikut warna provinsi.</p>{/if}
					</div>
				{/if}
			</div>
		</div>
	{/if}
</section>
<p class="no-print mt-2 text-xs text-stone-400">
	Penjualan setahun (nota JUAL, tanpa nota batal) menurut alamat customer di master customer. Provinsi dari kolom wilayah; bila kosong, dari kota. Kalimantan Utara digabung ke Kalimantan Timur dan
	provinsi pemekaran Papua ke Papua / Papua Barat (batas lama). Kota yang tidak dikenali & customer tanpa kota tidak muncul sebagai lingkaran — lihat daftar di samping peta.
	Batas provinsi: Natural Earth. Koordinat kota: GeoNames (CC BY 4.0).
</p>
