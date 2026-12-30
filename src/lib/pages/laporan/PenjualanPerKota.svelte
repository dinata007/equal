<script lang="ts">
	/**
	 * Report Customer: komposisi penjualan setahun per provinsi customer; provinsi dipilih (di peta atau di kartu ini) → per kota di provinsi itu.
	 * Grafik bulat (20 terbesar + "Lainnya") dan tabel bentuk pivot (Jan–Des, Total, Porsi). Isi: nilai jual (Rp), qty, atau jumlah customer berbeda yang membeli.
	 * Klik kota (baris tabel / potongan grafik) → tabel di samping grafik berganti jadi rincian kota itu, dengan tab
	 * Kategori (awal) / Department / Nama Pendek Dept / Bahan / Warna / Size (data detail Report Customer) / Customer.
	 * Data pivot yang sama dengan Analisa Penjualan per Customer (toko-report-penjualan.ts); provinsi & kota = aturan yang sama dengan peta (domain/peta.ts).
	 */
	import { untrack } from 'svelte';
	import { loadGeo, namaWilayah, wilayahCustomer, type PetaData } from '#lib/domain/peta.ts';
	import { money, num, short } from '#lib/util/format.ts';
	import type { PivotReport } from '#lib/server/toko-report-penjualan.ts';
	import Donut, { type Slice } from '#lib/components/chart/Donut.svelte';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';

	let {
		data,
		loading,
		error,
		year,
		location,
		prov = $bindable('')
	}: { data: PivotReport | null; loading: boolean; error: string; year: number; location: string; prov?: string } = $props();

	let peta = $state<PetaData | null>(null);
	/** data peta selesai dimuat (atau gagal: provinsi hanya dari master customer) */
	let ready = $state(false);
	$effect(() => {
		loadGeo()
			.then((g) => (peta = g))
			.catch(() => {})
			.finally(() => (ready = true));
	});

	/** = FACT_SIZE di toko-report-penjualan.ts: [design, customer, bulan, qty, nilai jual, nilai terima] */
	const STRIDE = 6;
	/** provinsi / kota bernama di grafik; sisanya digabung "Lainnya" */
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

	/** provinsi & nama kota per customer; nama kota = ejaan dengan penjualan terbesar di provinsi itu */
	const places = $derived.by(() => {
		const out: { pk: string; kota: string }[] = [];
		if (!data || !ready) return out;
		const kotas = data.kotas ?? [];
		const provs = data.provs ?? [];
		const memo = new Map<number, { pk: string; id: string; raw: string }>();
		const ejaan = new Map<string, Map<string, number>>();
		for (let i = 0; i < data.facts.length; i += STRIDE) {
			const ci = data.facts[i + 1];
			let w = memo.get(ci);
			if (!w) {
				const { pk, ck, raw } = wilayahCustomer(kotas[ci], provs[ci], peta);
				memo.set(ci, (w = { pk, id: `${pk}|${ck}`, raw }));
			}
			let e = ejaan.get(w.id);
			if (!e) ejaan.set(w.id, (e = new Map()));
			e.set(w.raw, (e.get(w.raw) ?? 0) + data.facts[i + 4]);
		}
		const label = new Map([...ejaan].map(([id, e]) => [id, [...e].sort((a, b) => b[1] - a[1])[0][0]]));
		for (const [ci, w] of memo) out[ci] = { pk: w.pk, kota: label.get(w.id)! };
		return out;
	});
	/** provinsi terpilih; yang tidak ada lagi (mis. ganti tahun) dianggap tidak dipilih */
	const selProv = $derived(prov && places.some((p) => p?.pk === prov) ? prov : '');
	const unit = $derived(selProv ? 'kota' : 'provinsi');
	const Unit = $derived(selProv ? 'Kota' : 'Provinsi');
	/** kelompok customer: provinsi, atau kota bila provinsi dipilih; undefined = di luar provinsi terpilih */
	const groupOf = (ci: number): string | undefined => {
		const p = places[ci];
		return !p ? undefined : !selProv ? p.pk : p.pk === selProv ? p.kota : undefined;
	};
	const nameOf = (k: string) => (selProv ? k : namaWilayah(k));

	/** satu baris = satu provinsi / kota (`kota` = kunci kelompok, lihat groupOf) */
	type Row = { id: string; kota: string; amt: number; qty: number; cust: number; share: number };
	const rows = $derived.by<Row[]>(() => {
		if (!data) return [];
		const m = new Map<string, { amt: number; qty: number; cust: Set<number> }>();
		for (let i = 0; i < data.facts.length; i += STRIDE) {
			const ci = data.facts[i + 1];
			const kota = groupOf(ci);
			if (kota === undefined) continue;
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

	/* ---------------- pivot: nilai per bulan (Jan–Des) menurut isi terpilih ---------------- */
	const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	type Acc = { amt: number; qty: number; cust: Set<number>; mAmt: number[]; mQty: number[]; mCust: Set<number>[] };
	const newAcc = (): Acc => ({ amt: 0, qty: 0, cust: new Set(), mAmt: Array(12).fill(0), mQty: Array(12).fill(0), mCust: Array.from({ length: 12 }, () => new Set<number>()) });
	function addFact(a: Acc, i: number) {
		const f = data!.facts;
		const m = f[i + 2] - 1;
		const ci = f[i + 1];
		a.qty += f[i + 3];
		a.amt += f[i + 4];
		a.cust.add(ci);
		a.mQty[m] += f[i + 3];
		a.mAmt[m] += f[i + 4];
		a.mCust[m].add(ci);
	}
	/** nilai per bulan & total sesuai isi; Customer = jumlah customer berbeda (bulan & setahun dihitung sendiri, tidak dijumlah) */
	const monthsOf = (a: Acc) => (measure === 'amt' ? a.mAmt : measure === 'qty' ? a.mQty : a.mCust.map((x) => x.size));
	const totalOf = (a: Acc) => (measure === 'amt' ? a.amt : measure === 'qty' ? a.qty : a.cust.size);
	type PivotRow = { id: string; months: number[]; total: number; share: number };
	const finish = <T extends PivotRow>(list: T[]) => {
		const t = list.reduce((s, r) => s + r.total, 0);
		for (const r of list) r.share = t ? (r.total / t) * 100 : 0;
		return list;
	};

	/** tabel provinsi / kota bentuk pivot */
	type KotaRow = PivotRow & { kota: string };
	const kotaRows = $derived.by<KotaRow[]>(() => {
		if (!data) return [];
		const m = new Map<string, Acc>();
		for (let i = 0; i < data.facts.length; i += STRIDE) {
			const kota = groupOf(data.facts[i + 1]);
			if (kota === undefined) continue;
			let a = m.get(kota);
			if (!a) m.set(kota, (a = newAcc()));
			addFact(a, i);
		}
		const list = [...m.entries()].filter(([, a]) => a.amt || a.qty).map(([kota, a]) => ({ id: kota, kota, months: monthsOf(a), total: totalOf(a), share: 0 }));
		return finish(list).sort((a, b) => b.total - a.total || a.kota.localeCompare(b.kota));
	});

	const topKeys = $derived(new Set(rows.slice(0, TOP).map((r) => r.kota)));
	const slices = $derived.by<Slice[]>(() => {
		const out: Slice[] = rows.slice(0, TOP).map((r, i) => ({ key: r.kota, label: nameOf(r.kota), value: r[measure], color: colorOf(i) }));
		const rest = rows.slice(TOP);
		if (rest.length) out.push({ key: OTHER, label: `Lainnya (${num(rest.length)} ${unit})`, value: rest.reduce((t, r) => t + r[measure], 0), color: 'var(--viz-muted)' });
		return out;
	});
	/** klik segmen / legenda: tabel hanya kota itu (atau kota-kota di "Lainnya"); klik lagi untuk semua */
	const shown = $derived(!selected ? kotaRows : selected === OTHER ? kotaRows.filter((r) => !topKeys.has(r.kota)) : kotaRows.filter((r) => r.kota === selected));
	const selectedLabel = $derived(selected === OTHER ? `${unit} lainnya` : nameOf(selected));

	/* ---------------- rincian satu kota per department ---------------- */
	let detailKota = $state('');
	let cardEl = $state<HTMLElement>();
	/** ganti provinsi dari kartu ini; peta di atas ikut berubah tinggi → jaga kartu tetap terlihat */
	function setProv(p: string) {
		prov = p;
		requestAnimationFrame(() => cardEl?.scrollIntoView({ block: 'start' }));
	}
	// provinsi diganti (dari peta / kartu ini) → mulai lagi dari daftar kota / provinsi
	$effect.pre(() => {
		void prov;
		untrack(closeDetail);
	});
	/** klik provinsi → daftar kotanya; klik kota → tabel berganti jadi rincian kota itu (grafik ikut menandai) */
	function openDetail(kota: string) {
		if (!selProv) return setProv(kota);
		// setiap buka kota mulai dari rincian per Kategori
		if (detailKota !== kota) detailSel = ['kat'];
		detailKota = kota;
		selected = kota;
	}
	function closeDetail() {
		detailKota = '';
		selected = '';
	}
	/** kota yang dirinci tidak ada lagi (mis. ganti tahun) → kembali ke daftar kota */
	const detailOpen = $derived(!!selProv && !!detailKota && rows.some((r) => r.kota === detailKota));
	/** tab rincian kota; withKat = dirangkum per kategori juga (nama department / nama pendek bisa sama di kategori lain) */
	const DETAIL_TABS = [
		{ key: 'kat', label: 'Kategori', idx: 0, withKat: false },
		{ key: 'dept', label: 'Department', idx: 1, withKat: true },
		{ key: 'dnp', label: 'Nama Pendek Dept', idx: 7, withKat: true },
		{ key: 'bahan', label: 'Bahan', idx: 4, withKat: false },
		{ key: 'warna', label: 'Warna', idx: 5, withKat: false },
		{ key: 'size', label: 'Size', idx: 6, withKat: false },
		// idx −1 = per customer (nama customer kota itu), bukan atribut design
		{ key: 'cust', label: 'Customer', idx: -1, withKat: false }
	] as const;
	type DetailTab = (typeof DETAIL_TABS)[number];
	type TabKey = DetailTab['key'];
	/** tab yang aktif (boleh lebih dari satu, seperti Baris di pivot); awal = Kategori saja */
	let detailSel = $state<TabKey[]>(['kat']);
	function toggleTab(k: TabKey) {
		// minimal satu tab tetap aktif
		if (detailSel.includes(k)) {
			if (detailSel.length > 1) detailSel = detailSel.filter((x) => x !== k);
		} else detailSel = [...detailSel, k];
	}
	/** tab aktif urut tampil; Department / Nama Pendek Dept tanpa Kategori → kolom Kategori ikut (nama bisa sama di kategori lain) */
	const activeTabs = $derived(DETAIL_TABS.filter((t) => detailSel.includes(t.key)));
	const withKat = $derived(!detailSel.includes('kat') && activeTabs.some((t) => t.withKat));
	const dimTabs = $derived<DetailTab[]>(withKat ? [DETAIL_TABS[0], ...activeTabs] : activeTabs);
	const tabLabel = $derived(activeTabs.map((t) => t.label).join(' + '));
	const tabKey = $derived(dimTabs.map((t) => t.key).join(','));
	/** data dimuat sebelum server mengirim atribut tab ini (mis. nama pendek dept) → minta muat ulang, jangan tampilkan "-" semua */
	const missingTab = $derived(
		!data || !data.designs.length ? undefined : activeTabs.find((t) => t.idx >= 0 && !data!.designs.some((d) => d && d.length > t.idx))
	);
	type DeptRow = PivotRow & { vals: string[] };
	const deptRows = $derived.by<DeptRow[]>(() => {
		if (!data || !detailOpen) return [];
		const tabs = dimTabs;
		const m = new Map<string, { vals: string[]; a: Acc }>();
		for (let i = 0; i < data.facts.length; i += STRIDE) {
			const ci = data.facts[i + 1];
			if (groupOf(ci) !== detailKota) continue;
			const design = data.designs[data.facts[i]] as string[] | undefined;
			// nilai tiap tab aktif: atribut design (kategori / department / nama pendek / bahan / warna / size) atau nama customer
			const vals = tabs.map((t) => {
				const idx: number = t.idx;
				return idx < 0 ? (data!.customers[ci] ?? '-') : (design?.[idx] ?? '-');
			});
			const key = vals.join('');
			let r = m.get(key);
			if (!r) m.set(key, (r = { vals, a: newAcc() }));
			addFact(r.a, i);
		}
		const list = [...m.entries()].filter(([, r]) => r.a.amt || r.a.qty).map(([id, r]) => ({ id, vals: r.vals, months: monthsOf(r.a), total: totalOf(r.a), share: 0 }));
		return finish(list).sort((a, b) => b.total - a.total || a.vals.join().localeCompare(b.vals.join()));
	});
	const detailTotal = $derived(rows.find((r) => r.kota === detailKota));

	const fmt = $derived(measure === 'amt' ? short : measure === 'qty' ? (v: number) => `${num(v)} pcs` : (v: number) => `${num(v)} customer`);
	const pct = (v: number) => `${v.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;
	/** kolom pivot: Jan–Des, Total, Porsi; jumlah customer tidak dijumlah antar baris (customer bisa ada di beberapa baris) */
	const fmtCell = $derived(measure === 'amt' ? money : num);
	function pivotCols<T extends PivotRow>(): Col<T>[] {
		const additive = measure !== 'cust';
		return [
			...MONTHS.map((m, i): Col<T> => ({ key: `m${i + 1}`, label: m, align: 'right', value: (r) => r.months[i], format: (v) => (v ? fmtCell(v) : ''), sum: additive, filter: false })),
			{ key: 'total', label: measure === 'cust' ? 'Setahun' : 'Total', align: 'right', value: (r) => r.total, format: (v) => fmtCell(v), sum: additive, class: 'font-semibold', filter: false },
			{ key: 'share', label: 'Porsi', align: 'right', value: (r) => r.share, format: pct, filter: false }
		];
	}
	const columns = $derived<Col<KotaRow>[]>([{ key: 'kota', label: Unit, value: (r) => nameOf(r.kota), class: 'font-medium' }, ...pivotCols<KotaRow>()]);
	const deptColumns = $derived<Col<DeptRow>[]>([
		...dimTabs.map((t, i): Col<DeptRow> => ({ key: `d_${t.key}`, label: t.label, value: (r) => r.vals[i], class: i === dimTabs.length - 1 ? 'font-medium' : 'text-stone-600 dark:text-stone-300' })),
		...pivotCols<DeptRow>()
	]);
	const segCls = (on: boolean) => `h-8 rounded-[10px] px-3 text-sm font-medium transition ${on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`;
</script>

<section class="card scroll-mt-4 overflow-clip" bind:this={cardEl}>
	<div class="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div>
			<h2 class="font-semibold">Penjualan per {Unit}{selProv ? ` · ${namaWilayah(selProv)}` : ''}</h2>
			<p class="text-xs text-stone-500">{location} · Tahun {year} · {num(rows.length)} {unit} · {selProv ? 'klik kota untuk detail per kategori' : 'klik provinsi (di sini atau di peta) untuk penjualan per kota'}</p>
		</div>
		<div class="no-print flex flex-wrap items-center gap-2">
			{#if selProv}<button type="button" class="btn btn-ghost btn-sm" onclick={() => setProv('')}>← Semua provinsi</button>{/if}
			<span class="text-xs text-stone-500">Isi:</span>
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Isi grafik {unit}">
				{#each MEASURES as m (m.key)}
					<button type="button" class={segCls(measure === m.key)} aria-pressed={measure === m.key} onclick={() => (measure = m.key)}>{m.label}</button>
				{/each}
			</div>
		</div>
	</div>

	{#if error}
		<div class="p-4 text-sm text-rose-600">{error}</div>
	{:else if (loading && !data) || (data && !ready)}
		<div class="p-8 text-center text-sm text-stone-500">Memuat penjualan per provinsi…</div>
	{:else if !rows.length}
		<div class="p-8 text-center text-sm text-stone-400">Tidak ada penjualan pada tahun {year}</div>
	{:else}
		<!-- grafik + daftar kota di atas, tabel / detail kota di bawahnya -->
		<div class="grid gap-4 p-4">
			<div>
				<Donut items={slices} {fmt} columns={2} centerLabel={MEASURES.find((x) => x.key === measure)?.center ?? ''} {selected} onselect={(k) => {
						// potongan provinsi: kota-kotanya; potongan kota: rincian kota itu (klik lagi = kembali); "Lainnya": tabel yang kecil-kecil
						if (selected === k) closeDetail();
						else if (k === OTHER) ((detailKota = ''), (selected = OTHER));
						else openDetail(k);
					}} />
			</div>
			<div class="min-w-0">
				{#if detailOpen}
					<!-- rincian kota terpilih per department -->
					<div class="mb-2 flex flex-wrap items-center justify-between gap-2">
						<div class="min-w-0">
							<p class="font-medium">Detail {detailKota} per {tabLabel}</p>
							<p class="text-xs text-stone-500">
								{#if detailTotal}{num(detailTotal.cust)} customer · {num(detailTotal.qty)} pcs · Rp {money(detailTotal.amt)} ·{/if}
								{num(deptRows.length)} baris
							</p>
						</div>
						<button type="button" class="btn btn-ghost btn-sm" onclick={closeDetail}>← Semua kota</button>
					</div>
					<!-- tab rincian -->
					<div class="scroll-tabs -mx-1 mb-2 flex gap-1 overflow-x-auto px-1" role="group" aria-label="Rincian kota per (boleh pilih lebih dari satu)">
						{#each DETAIL_TABS as t (t.key)}
							<button
								type="button"
								aria-pressed={detailSel.includes(t.key)}
								class="shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition {detailSel.includes(t.key) ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900' : 'bg-stone-100 text-stone-600 hover:text-stone-900 dark:bg-stone-800 dark:text-stone-300 dark:hover:text-stone-100'}"
								onclick={() => toggleTab(t.key)}>{t.label}</button
							>
						{/each}
					</div>
					{#if missingTab}
						<p class="rounded-xl bg-amber-50 px-3 py-6 text-center text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
							Data {missingTab?.label.toLowerCase()} belum termuat. Muat ulang halaman (F5) untuk mengambil data terbaru.
						</p>
					{:else}
					<div class="overflow-clip rounded-xl border border-stone-100 dark:border-stone-800">
						{#key `${detailKota}|${measure}|${tabKey}`}
							<DataTable
								id="report-customer:kota-pivot-{tabKey}"
								rows={deptRows}
								columns={deptColumns}
								freeze={dimTabs.length}
								selectable={false}
								smallText
								rowKey={(r) => r.id}
								initialSort={{ key: 'total', dir: -1 }}
								searchPlaceholder="Cari {dimTabs.map((t) => t.label.toLowerCase()).join(', ')}…"
								exportName="Penjualan {detailKota} {namaWilayah(selProv)} per {tabLabel} {location} {year}"
								empty="Tidak ada penjualan"
								pageSize={10}
							/>
						{/key}
					</div>
					{/if}
				{:else}
					{#if selected}
						<p class="mb-2 flex items-center justify-between gap-2 text-xs text-stone-500">
							<span>Menampilkan <b class="font-medium text-stone-700 dark:text-stone-200">{selectedLabel}</b></span>
							<button type="button" class="btn btn-ghost btn-sm" onclick={closeDetail}>Semua {unit}</button>
						</p>
					{/if}
					<div class="overflow-clip rounded-xl border border-stone-100 dark:border-stone-800">
						{#key `${selProv}|${measure}`}
							<DataTable
								id="report-customer:{selProv ? 'kota' : 'prov'}-pivot"
								rows={shown}
								{columns}
								freeze={1}
								selectable={false}
								smallText
								rowKey={(r) => r.id}
								initialSort={{ key: 'total', dir: -1 }}
								searchPlaceholder="Cari {unit}…"
								exportName="Penjualan per {Unit} {selProv ? `${namaWilayah(selProv)} ` : ''}{location} {year}"
								empty="Tidak ada {unit}"
								pageSize={10}
								onrow={(r) => openDetail(r.kota)}
							/>
						{/key}
					</div>
				{/if}
			</div>
		</div>

	{/if}
</section>

<p class="no-print mt-2 text-xs text-stone-400">
	Porsi penjualan setahun per provinsi customer, atau per kota bila provinsi dipilih di peta atau di kartu ini (nota JUAL, tanpa nota batal); Rp = qty × harga − diskon per baris, Customer = jumlah customer berbeda yang membeli. Grafik menampilkan {TOP} provinsi / kota terbesar, sisanya digabung
	"Lainnya". Klik provinsi untuk melihat kota-kotanya. Klik kota (baris tabel atau potongan grafik) untuk mengganti tabel jadi rincian penjualan kota itu per kategori, lalu per department, nama pendek dept, bahan, warna, size atau customer lewat tab (boleh lebih dari satu, digabung seperti baris pivot); Tabel berbentuk pivot per bulan Jan–Des; isi Customer = jumlah customer berbeda yang membeli (per bulan & setahun dihitung sendiri, tidak dijumlah). Tombol "Semua kota" / "Semua provinsi" untuk kembali. Provinsi & kota dari master customer dengan aturan yang sama dengan peta; yang tidak dikenali masuk "Tanpa provinsi" / "Tanpa kota".
</p>
