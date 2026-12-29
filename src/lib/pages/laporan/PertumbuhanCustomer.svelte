<script lang="ts">
	/**
	 * Pertumbuhan customer per bulan dalam setahun (data pivot Report Penjualan):
	 * customer aktif = membeli di bulan itu; baru = pembelian pertamanya (sepanjang waktu) jatuh di bulan itu; lama = aktif − baru.
	 * Grafik batang bertumpuk (lama di bawah, baru di atas), satu sumbu jumlah customer, tooltip per bulan + tabel angka.
	 */
	import { num } from '#lib/util/format.ts';
	import type { PivotReport } from '#lib/server/toko-report-penjualan.ts';
	import Delta from '#lib/components/chart/Delta.svelte';

	let { data, loading, error, location }: { data: PivotReport | null; loading: boolean; error: string; location: string } = $props();

	const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
	/** = FACT_SIZE di toko-report-penjualan.ts */
	const STRIDE = 6;
	const pctChange = (cur: number, prev: number) => (prev ? ((cur - prev) / prev) * 100 : null);

	type Month = { m: number; aktif: number; baru: number; lama: number; growth: number | null };

	const year = $derived(data?.year ?? 0);
	/** tahun berjalan: s.d. bulan ini */
	const lastMonth = $derived(data?.asOf ? Number(data.asOf.slice(5, 7)) : 12);
	const runDay = $derived(data?.asOf ? Number(data.asOf.slice(8, 10)) : 0);

	const stats = $derived.by(() => {
		const active = Array.from({ length: 12 }, () => new Set<number>());
		const all = new Set<number>();
		if (data) {
			const { facts } = data;
			for (let i = 0; i < facts.length; i += STRIDE) {
				if (!facts[i + 3] && !facts[i + 4]) continue;
				active[facts[i + 2] - 1].add(facts[i + 1]);
				all.add(facts[i + 1]);
			}
		}
		const isNewIn = (ci: number, m: number) => {
			const f = data?.firstBuys?.[ci];
			return !!f && Number(f.slice(0, 4)) === year && Number(f.slice(5, 7)) === m + 1;
		};
		const months: Month[] = [];
		for (let m = 0; m < lastMonth; m++) {
			let baru = 0;
			for (const ci of active[m]) if (isNewIn(ci, m)) baru++;
			const aktif = active[m].size;
			months.push({ m, aktif, baru, lama: aktif - baru, growth: m ? pctChange(aktif, months[m - 1].aktif) : null });
		}
		const baruSetahun = months.reduce((s, x) => s + x.baru, 0);
		return { months, unique: all.size, baruSetahun, avg: months.length ? months.reduce((s, x) => s + x.aktif, 0) / months.length : 0 };
	});
	const last = $derived(stats.months.at(-1));

	/* ---------- geometri grafik ---------- */
	let w = $state(720);
	let hover = $state<number | null>(null);
	const height = 260;
	const pad = { l: 40, r: 12, t: 14, b: 28 };
	const iw = $derived(Math.max(10, w - pad.l - pad.r));
	const ih = height - pad.t - pad.b;
	const top = $derived.by(() => {
		const max = Math.max(1, ...stats.months.map((x) => x.aktif));
		const raw = max / 4;
		const p = Math.pow(10, Math.floor(Math.log10(raw)));
		return Math.max(4, ([1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw) ?? p * 10) * 4);
	});
	const ticks = $derived([0, 1, 2, 3, 4].map((i) => (top / 4) * i));
	/** 12 slot tetap agar posisi bulan tidak bergeser di tahun berjalan */
	const step = $derived(iw / 12);
	const bw = $derived(Math.max(6, Math.min(36, step * 0.6)));
	const y = (v: number) => pad.t + ih - (v / top) * ih;
	const GAP = 2;

	/** batang dengan ujung atas membulat 4px, bawah rata di garis dasar */
	function bar(x: number, y0: number, y1: number, round: boolean) {
		const h = y0 - y1;
		if (h <= 0) return '';
		const r = round ? Math.min(4, h, bw / 2) : 0;
		return `M${x},${y0} V${y1 + r} Q${x},${y1} ${x + r},${y1} H${x + bw - r} Q${x + bw},${y1} ${x + bw},${y1 + r} V${y0} Z`;
	}
	const tipX = $derived(hover == null ? 0 : Math.min(Math.max(pad.l + hover * step + step / 2, 90), w - 90));
</script>

<section class="card overflow-clip">
	<div class="border-b border-stone-100 p-3 dark:border-stone-800">
		<h2 class="font-semibold">Pertumbuhan Customer per Bulan</h2>
		<p class="text-xs text-stone-500">{location} · Tahun {year || '—'} · customer aktif = membeli di bulan itu</p>
	</div>

	{#if error}
		<div class="p-4 text-sm text-rose-600">{error}</div>
	{:else if loading && !data}
		<div class="p-8 text-center text-sm text-stone-500">Memuat pertumbuhan customer…</div>
	{:else if data}
		<div class="grid grid-cols-2 gap-3 border-b border-stone-100 p-3 lg:grid-cols-4 dark:border-stone-800">
			<div class="min-w-0"><p class="truncate text-xs text-stone-500">Customer aktif setahun</p><p class="text-lg font-semibold tabular-nums">{num(stats.unique)}</p></div>
			<div class="min-w-0"><p class="truncate text-xs text-stone-500">Customer baru setahun</p><p class="text-lg font-semibold tabular-nums">{num(stats.baruSetahun)}</p></div>
			<div class="min-w-0"><p class="truncate text-xs text-stone-500">Rata-rata aktif / bulan</p><p class="text-lg font-semibold tabular-nums">{num(Math.round(stats.avg))}</p></div>
			<div class="min-w-0">
				<p class="truncate text-xs text-stone-500">Aktif {last ? MONTHS[last.m] : '—'}{last && runDay && last.m + 1 === lastMonth ? ` (s.d. ${runDay})` : ''} vs bulan lalu</p>
				<p class="flex items-baseline gap-2 text-lg font-semibold tabular-nums">{num(last?.aktif ?? 0)} {#if last && last.m > 0}<Delta value={last.growth} />{/if}</p>
			</div>
		</div>

		<div class="p-3">
			<!-- legenda: 2 seri -->
			<div class="mb-2 flex items-center gap-4 text-xs text-stone-600 dark:text-stone-300">
				<span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-1)"></span>Customer lama</span>
				<span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-[3px]" style="background:var(--viz-2)"></span>Customer baru</span>
			</div>
			<div class="relative w-full min-w-0" bind:clientWidth={w}>
				<svg class="block" width={w} {height} role="img" aria-label="Customer aktif per bulan {year}: {stats.months.map((x) => `${MON[x.m]} ${x.aktif} (baru ${x.baru})`).join(', ')}">
					{#each ticks as t (t)}
						<line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="var(--viz-grid)" />
						<text x={pad.l - 8} y={y(t)} dy="0.32em" text-anchor="end" class="fill-stone-400 text-[10px] tabular-nums">{num(t)}</text>
					{/each}
					{#each MON as label, m (m)}
						<text x={pad.l + m * step + step / 2} y={height - 8} text-anchor="middle" class="text-[10px] {m < lastMonth ? 'fill-stone-500' : 'fill-stone-300 dark:fill-stone-600'}">{label}</text>
					{/each}
					{#each stats.months as x (x.m)}
						{@const bx = pad.l + x.m * step + (step - bw) / 2}
						{@const yLama = y(x.lama)}
						{@const yAll = y(x.aktif)}
						{@const dim = hover != null && hover !== x.m}
						<g class="transition-opacity" opacity={dim ? 0.4 : 1}>
							<path d={bar(bx, pad.t + ih, yLama, x.baru === 0)} fill="var(--viz-1)" />
							{#if x.baru > 0}
								<!-- sela 2px antar segmen -->
								<path d={bar(bx, x.lama > 0 ? yLama - GAP : pad.t + ih, Math.min(yAll, (x.lama > 0 ? yLama - GAP : pad.t + ih) - 1), true)} fill="var(--viz-2)" />
							{/if}
						</g>
						<!-- area hover selebar kolom bulan, lebih besar dari batang -->
						<rect x={pad.l + x.m * step} y={pad.t} width={step} height={ih} fill="transparent" role="presentation" onmouseenter={() => (hover = x.m)} onmouseleave={() => (hover = null)} />
					{/each}
					<line x1={pad.l} x2={w - pad.r} y1={pad.t + ih} y2={pad.t + ih} class="stroke-stone-300 dark:stroke-stone-700" />
				</svg>
				{#if hover != null && stats.months[hover]}
					{@const x = stats.months[hover]}
					<div class="pointer-events-none absolute top-1 z-10 w-44 -translate-x-1/2 rounded-lg border border-stone-200 bg-white p-2 text-xs shadow-lg dark:border-stone-700 dark:bg-stone-900" style="left:{tipX}px">
						<p class="mb-1 font-semibold">{MONTHS[x.m]} {year}{runDay && x.m + 1 === lastMonth ? ` (s.d. ${runDay})` : ''}</p>
						<p class="flex justify-between gap-2"><span class="text-stone-500">Aktif</span><span class="font-medium tabular-nums">{num(x.aktif)}</span></p>
						<p class="flex justify-between gap-2"><span class="inline-flex items-center gap-1.5 text-stone-500"><span class="size-2 rounded-[2px]" style="background:var(--viz-2)"></span>Baru</span><span class="tabular-nums">{num(x.baru)}</span></p>
						<p class="flex justify-between gap-2"><span class="inline-flex items-center gap-1.5 text-stone-500"><span class="size-2 rounded-[2px]" style="background:var(--viz-1)"></span>Lama</span><span class="tabular-nums">{num(x.lama)}</span></p>
						{#if x.m > 0}<p class="mt-1 flex justify-between gap-2 border-t border-stone-100 pt-1 dark:border-stone-800"><span class="text-stone-500">vs bulan lalu</span><Delta value={x.growth} size="xs" /></p>{/if}
					</div>
				{/if}
			</div>
		</div>

		<!-- tabel angka (bulan ke samping) -->
		<div class="overflow-x-auto border-t border-stone-100 dark:border-stone-800">
			<table class="tint-cols w-full text-xs tabular-nums">
				<thead>
					<tr class="text-stone-500">
						<th class="sticky left-0 bg-white px-3 py-2 text-left font-medium dark:bg-stone-900">Keterangan</th>
						{#each stats.months as x (x.m)}<th class="px-2 py-2 text-right font-medium">{MON[x.m]}</th>{/each}
					</tr>
				</thead>
				<tbody class="divide-y divide-stone-100 dark:divide-stone-800">
					<tr class="font-semibold">
						<td class="sticky left-0 bg-white px-3 py-1.5 dark:bg-stone-900">Customer aktif</td>
						{#each stats.months as x (x.m)}<td class="px-2 py-1.5 text-right">{num(x.aktif)}</td>{/each}
					</tr>
					<tr>
						<td class="sticky left-0 bg-white px-3 py-1.5 dark:bg-stone-900">Customer baru</td>
						{#each stats.months as x (x.m)}<td class="px-2 py-1.5 text-right">{x.baru ? num(x.baru) : '–'}</td>{/each}
					</tr>
					<tr>
						<td class="sticky left-0 bg-white px-3 py-1.5 dark:bg-stone-900">Customer lama</td>
						{#each stats.months as x (x.m)}<td class="px-2 py-1.5 text-right">{x.lama ? num(x.lama) : '–'}</td>{/each}
					</tr>
					<tr>
						<td class="sticky left-0 bg-white px-3 py-1.5 text-stone-500 dark:bg-stone-900">± aktif vs bulan lalu</td>
						{#each stats.months as x (x.m)}<td class="px-2 py-1.5 text-right">{#if x.m > 0}<Delta value={x.growth} size="xs" />{/if}</td>{/each}
					</tr>
				</tbody>
			</table>
		</div>
	{/if}
</section>
<p class="no-print mt-2 text-xs text-stone-400">
	Customer aktif = customer yang membeli (nota JUAL, tanpa batal) di bulan itu; customer baru = pembelian pertamanya sepanjang waktu jatuh di bulan itu; customer lama = sudah pernah membeli
	sebelumnya. "Customer aktif setahun" menghitung tiap customer sekali.{#if runDay} Bulan berjalan baru s.d. tanggal {runDay}.{/if}
</p>
