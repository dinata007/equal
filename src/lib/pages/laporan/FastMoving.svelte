<script lang="ts">
	/**
	 * Laporan fast moving per bulan: pilih bulan di atas tabel → design yang pertama kali diterima toko di bulan itu; stok, qty & status per 10 hari
	 * sejak tgl terima pertama (hari 1–10 s.d. 51–60), urut qty terjual bulan itu terbanyak. 10 baris per halaman.
	 * Tab Design / Kategori / Departemen / Tgl Terima (boleh lebih dari satu) = kolom baris; tanpa Design tabel dirangkum per gabungan pilihan,
	 * klik barisnya → daftar design di dalamnya. Klik baris design → fotonya. Data dari toko-report-fastmoving.ts (periode 10 hari setahun).
	 */
	import { ArrowUp, Check, X } from '@lucide/svelte';
	import { addDays, date, num } from '#lib/util/format.ts';
	import type { FastMovingReport } from '#lib/server/toko-report-fastmoving.ts';
	import DataTable from '#lib/components/data/DataTable.svelte';
	import type { Col } from '#lib/components/data/types.ts';
	import { TINTS, TINT_EXTRA, tintCols } from '#lib/components/data/tints.ts';
	import Sheet from '#lib/components/ui/Sheet.svelte';
	import FotoDesign from './FotoDesign.svelte';

	let { data, loading, error, year, location }: { data: FastMovingReport | null; loading: boolean; error: string; year: number; location: string } = $props();

	const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

	let query = $state('');

	const y = $derived(data?.year ?? year);
	/** tahun berjalan: bulan terakhir yang boleh dipilih = bulan hari ini */
	const asOf = $derived(data?.asOf ?? null);
	const maxMonth = $derived(asOf ? +asOf.slice(5, 7) : 12);
	/** bulan terpilih (1–12); belum dipilih / melewati bulan berjalan → bulan terakhir */
	let monthSel = $state<number | null>(null);
	const month = $derived(monthSel != null && monthSel <= maxMonth ? monthSel : maxMonth);
	type Status = 'Fast' | 'Mid' | 'Slow' | '-';
	/** stok (barang tersedia), qty & sell-through per 10 hari sejak tgl terima pertama: null = periode belum dimulai / belum ada terima */
	type Win = { stok: number; qty: number; st: number | null; status: Status; partial: boolean } | null;
	type Row = {
		id: string;
		rank: number;
		design: string;
		kat: string;
		sub: string;
		/** jumlah design (baris kelompok; baris design = 1) */
		n: number;
		/** tgl terima pertama design di toko ('' = tidak ada catatan terima) */
		d0: string;
		/** qty / nilai jual tgl 1–10, 11–20, 21–akhir bulan terpilih */
		qty: number[];
		amt: number[];
		totalQty: number;
		totalAmt: number;
		/** diterima & terjual sejak terima pertama s.d. hari ini */
		terima: number;
		jual: number;
		/** hari 1–10, 11–20, …, 51–60 sejak tgl terima pertama */
		win: Win[];
	};

	/** jumlah kolom 10 hari sejak terima (6 = s.d. hari ke-60; sama dengan FAST_WINDOWS di server) */
	const WINDOWS = 6;
	/** sell-through (per 10 hari): ≥ 80% Fast, ≥ 60% Mid, di bawahnya Slow; tidak ada barang tersedia → "-" */
	const statusOf = (st: number | null): Status => (st == null ? '-' : st >= 80 ? 'Fast' : st >= 60 ? 'Mid' : 'Slow');
	const STATUS_CLS: Record<Status, string> = {
		Fast: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
		Mid: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
		Slow: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
		'-': 'text-stone-400'
	};

	/** per indeks design: [diterima, terjual] per 10 hari sejak terima pertama (indeks 0–5; 6 = sesudah hari ke-60) */
	const weeks = $derived.by(() => {
		const m = new Map<number, [number, number][]>();
		const w = data?.stWindows;
		if (!w) return m;
		for (let i = 0; i < w.length; i += 4) {
			let t = m.get(w[i]);
			if (!t) m.set(w[i], (t = Array.from({ length: WINDOWS + 1 }, () => [0, 0] as [number, number])));
			const k = Math.min(w[i + 1], WINDOWS);
			t[k][0] += w[i + 2];
			t[k][1] += w[i + 3];
		}
		return m;
	});

	/**
	 * sell-through per 10 hari sejak d0 (bukan kumulatif): terjual di 10 hari itu ÷ barang tersedia di 10 hari itu
	 * (sisa awal = diterima − terjual sebelumnya, + diterima di 10 hari itu); belum dimulai → null, masih berjalan → partial
	 */
	function windowsOf(d0: string, wk: [number, number][] | undefined, today: string): Win[] {
		let sisa = 0;
		return Array.from({ length: WINDOWS }, (_, k): Win => {
			const [terima, qty] = wk?.[k] ?? [0, 0];
			const avail = sisa + terima;
			sisa = avail - qty;
			if (!d0 || addDays(d0, 10 * k) > today) return null;
			const st = avail > 0 ? (qty / avail) * 100 : null;
			// qty = terjual di 10 hari itu saja (hari 1–10 termasuk jual sebelum tgl terima)
			return { stok: avail, qty, st, status: statusOf(st), partial: addDays(d0, 10 * k + 9) > today };
		});
	}

	const rows = $derived.by<Row[]>(() => {
		if (!data) return [];
		const { designs, facts } = data;
		const today = data.today ?? data.asOf ?? `${y}-12-31`;
		/** hanya design yang pertama kali diterima toko di bulan terpilih */
		const ym = `${y}-${String(month).padStart(2, '0')}`;
		const map = new Map<number, Row>();
		designs.forEach(([id, design, kat, , , d0 = '', sub = '-'], di) => {
			if (d0.slice(0, 7) !== ym) return;
			const wk = weeks.get(di);
			const [terima, jual] = (wk ?? []).reduce((s, [t, j]) => [s[0] + t, s[1] + j], [0, 0]);
			map.set(di, { id, rank: 0, design, kat, sub, n: 1, d0, qty: [0, 0, 0], amt: [0, 0, 0], totalQty: 0, totalAmt: 0, terima, jual, win: windowsOf(d0, wk, today) });
		});
		// qty / nilai jual di bulan terpilih (tgl 1–10, 11–20, 21–akhir)
		const p0 = (month - 1) * 3;
		for (let i = 0; i < facts.length; i += 4) {
			const p = facts[i + 1];
			const row = p >= p0 && p <= p0 + 2 && map.get(facts[i]);
			if (!row) continue;
			row.qty[p - p0] += facts[i + 2];
			row.amt[p - p0] += facts[i + 3];
			row.totalQty += facts[i + 2];
			row.totalAmt += facts[i + 3];
		}
		// peringkat = qty terjual bulan ini (tgl 1–10 + 11–20 + 21–akhir) terbanyak; sama banyak → 1–10, 11–20, 21–akhir, lalu nilai jual
		const list = [...map.values()].sort(
			(a, b) => b.totalQty - a.totalQty || b.qty[0] - a.qty[0] || b.qty[1] - a.qty[1] || b.qty[2] - a.qty[2] || b.totalAmt - a.totalAmt || a.design.localeCompare(b.design)
		);
		list.forEach((r, i) => (r.rank = i + 1));
		return list;
	});

	/* ---------------- tab baris: design / kategori / departemen / tgl terima, boleh lebih dari satu ---------------- */
	type Dim = 'design' | 'kat' | 'sub' | 'd0';
	const DIMS: { key: Dim; label: string }[] = [
		{ key: 'design', label: 'Design' },
		{ key: 'kat', label: 'Kategori' },
		{ key: 'sub', label: 'Departemen' },
		{ key: 'd0', label: 'Tgl Terima' }
	];
	const DEFAULT: Dim[] = ['design'];
	let active = $state<Dim[]>(DEFAULT);
	const dims = $derived(DIMS.filter((d) => active.includes(d.key)));
	const dimsKey = $derived(dims.map((d) => d.key).join(','));
	const byDesign = $derived(active.includes('design'));
	/** kelompok yang diklik → hanya design di kelompok itu; `back` = pilihan tab sebelum diklik */
	let pick = $state<{ dims: Dim[]; key: string; label: string; back: Dim[] } | null>(null);
	const groupKey = (r: Row, ds: Dim[]) => ds.map((d) => (d === 'design' ? r.id : r[d])).join('\x1f');
	function toggle(d: Dim) {
		// minimal satu tab tetap aktif
		if (active.includes(d) && active.length === 1) return;
		active = active.includes(d) ? active.filter((x) => x !== d) : [...active, d];
		query = '';
	}
	function openGroup(r: Row) {
		const ds = dims.map((d) => d.key);
		pick = { dims: ds, key: r.id, label: ds.map((d) => (d === 'd0' ? `Terima ${date(r.d0)}` : d === 'kat' ? r.kat : r.sub)).join(' · '), back: active };
		active = [...active, 'design'];
		query = '';
	}
	function closeGroup() {
		if (pick) active = pick.back;
		pick = null;
		query = '';
	}
	/** design yang diklik → popup foto */
	let foto = $state<Row | null>(null);
	let fotoOpen = $state(false);
	function openFoto(r: Row) {
		foto = r;
		fotoOpen = true;
	}
	const base = $derived(pick ? rows.filter((r) => groupKey(r, pick!.dims) === pick!.key) : rows);

	/** jumlah kelompok: stok & qty dijumlah, status dari qty ÷ stok gabungan (hanya design yang periodenya sudah mulai) */
	const groups = $derived.by<Row[]>(() => {
		if (byDesign) return [];
		const ds = dims.map((d) => d.key);
		const onlyDate = dimsKey === 'd0';
		const map = new Map<string, Row>();
		for (const r of base) {
			const id = groupKey(r, ds);
			let g = map.get(id);
			if (!g) map.set(id, (g = { ...r, id, design: '', n: 0, qty: [0, 0, 0], amt: [0, 0, 0], totalQty: 0, totalAmt: 0, terima: 0, jual: 0, win: Array(WINDOWS).fill(null) }));
			g.n += 1;
			g.totalQty += r.totalQty;
			g.totalAmt += r.totalAmt;
			g.terima += r.terima;
			g.jual += r.jual;
			g.win = g.win.map((a, k): Win => {
				const b = r.win[k];
				if (!a || !b) return a ?? b;
				const stok = a.stok + b.stok;
				const qty = a.qty + b.qty;
				const st = stok > 0 ? (qty / stok) * 100 : null;
				return { stok, qty, st, status: statusOf(st), partial: a.partial || b.partial };
			});
		}
		// hanya tgl terima → urut tanggal; selain itu urut qty terjual bulan ini terbanyak
		const list = [...map.values()].sort((a, b) => (onlyDate ? a.d0.localeCompare(b.d0) : b.totalQty - a.totalQty || b.totalAmt - a.totalAmt || a.id.localeCompare(b.id)));
		list.forEach((r, i) => (r.rank = i + 1));
		return list;
	});
	const shown = $derived(byDesign ? base : groups);

	/** persen gabungan untuk baris total: jumlah terjual ÷ jumlah stok / diterima (bukan rata-rata persen tiap design) */
	const persenTotal = (list: Row[], jual: (r: Row) => number, dari: (r: Row) => number) => {
		const d = list.reduce((t, r) => t + dari(r), 0);
		return d > 0 ? `${Math.round((list.reduce((t, r) => t + jual(r), 0) / d) * 100)}%` : '';
	};

	/** laku 100%: semua yang diterima sudah terjual */
	const habis = (r: Row) => r.terima > 0 && r.jual >= r.terima;
	/** di atas 100%: terjual lebih banyak dari yang diterima */
	const lebih = (r: Row) => r.terima > 0 && r.jual > r.terima;
	const jmlLebih = $derived(rows.filter(lebih).length);
	const jmlHabis = $derived(rows.filter(habis).length - jmlLebih);
	/** % terjual; belum habis tidak dibulatkan jadi 100%, di atas 100% paling sedikit tampil 101% */
	const fmtTerjual = (v: number | '') => (v === '' ? '–' : `${v < 100 ? Math.min(99, Math.round(v)) : v > 100 ? Math.max(101, Math.round(v)) : 100}%`);

	/** kolom depan = tab yang aktif (+ jumlah design bila tidak per design) */
	const headCols = $derived.by<Col<Row>[]>(() => {
		const all: Record<Dim, Col<Row>> = {
			design: { key: 'design', label: 'Nama Design', value: (r) => r.design },
			kat: { key: 'kat', label: 'Kategori', value: (r) => r.kat },
			sub: { key: 'sub', label: 'Departemen', value: (r) => r.sub },
			d0: { key: 'd0', label: 'Tgl Terima', value: (r) => r.d0, format: (v) => (v ? date(v) : '–'), filter: 'date' }
		};
		const cols = dims.map((d, i): Col<Row> => (i === 0 ? { ...all[d.key], class: 'font-medium' } : all[d.key]));
		return byDesign ? cols : [...cols, { key: 'n', label: 'Jml Design', align: 'right', value: (r) => r.n, format: num, sum: true, filter: false }];
	});
	const columns = $derived(tintCols<Row>([
		{ key: 'rank', label: '#', align: 'right', value: (r) => r.rank, format: num, cell: rankCell, filter: false, width: 68 },
		...headCols,
		...Array.from({ length: WINDOWS }, (_, k): Col<Row>[] => {
			const mg = `${k * 10 + 1}–${k * 10 + 10}`;
			const tint = TINTS[k];
			return [
				// stok = barang tersedia di 10 hari itu (sisa sebelumnya + diterima di 10 hari itu), pembagi status
				{ key: `s${k + 1}`, tint, label: `Stok ${mg}`, align: 'right', value: (r) => (r.win[k] ? r.win[k].stok : ''), format: (v) => (v === '' ? '' : num(v)), sum: true, filter: false },
				// qty terjual di 10 hari itu, lalu status (sell-through 10 hari itu)
				{ key: `q${k + 1}`, tint, label: `Qty ${mg}`, align: 'right', value: (r) => (r.win[k] ? r.win[k].qty : ''), format: (v) => (v === '' ? '' : num(v)), sum: true, filter: false },
				// nilai = status (filter pilihan Fast/Mid/Slow; urut Fast → Mid → Slow), tampil status + sell-through %
				{ key: `w${k + 1}`, tint, label: `Status ${mg}`, value: (r) => r.win[k]?.status ?? '', cell: winCells[k], filter: 'select', total: (list) => persenTotal(list, (r) => r.win[k]?.qty ?? 0, (r) => r.win[k]?.stok ?? 0) }
			];
		}).flat(),
		{ key: 'terima', label: 'Diterima', align: 'right', value: (r) => r.terima, format: num, sum: true, filter: false },
		{ key: 'jual', label: 'Terjual', align: 'right', value: (r) => r.jual, format: num, sum: true, filter: false },
		// terjual ÷ diterima sejak terima pertama s.d. hari ini
		{ key: 'pct', label: '% Terjual', align: 'right', value: (r) => (r.terima > 0 ? (r.jual / r.terima) * 100 : ''), format: fmtTerjual, cell: pctCell, filter: false, total: (list) => persenTotal(list, (r) => r.jual, (r) => r.terima) }
	], (k) => (k === 'terima' || k === 'jual' || k === 'pct' ? TINT_EXTRA : undefined)));
	const winCells = [win1, win2, win3, win4, win5, win6];
</script>

{#snippet rankCell(r: Row)}
	<span class="inline-flex items-center justify-end gap-1.5">
		{#if lebih(r)}<span class="grid size-4 shrink-0 place-items-center rounded-full bg-violet-600 text-white" role="img" aria-label="Laku di atas 100%" title="Laku di atas 100% (terjual lebih banyak dari diterima)"><ArrowUp class="size-3" strokeWidth={3} /></span>
		{:else if habis(r)}<span class="grid size-4 shrink-0 place-items-center rounded-full bg-emerald-600 text-white" role="img" aria-label="Laku 100%" title="Laku 100%"><Check class="size-3" strokeWidth={3} /></span>{/if}
		{num(r.rank)}
	</span>
{/snippet}
{#snippet pctCell(r: Row)}
	{@const teks = fmtTerjual(r.terima > 0 ? (r.jual / r.terima) * 100 : '')}
	{#if habis(r)}<span class="inline-flex rounded-full {lebih(r) ? 'bg-violet-600' : 'bg-emerald-600'} px-2 py-0.5 text-[11px] font-semibold text-white">{teks}</span>{:else}{teks}{/if}
{/snippet}
{#snippet winCell(w: Win)}
	{#if w}
		<span class="inline-flex items-center gap-1.5 whitespace-nowrap">
			<span class="inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold {STATUS_CLS[w.status]}">{w.status}</span>
			<span class="text-stone-500 tabular-nums">{w.st == null ? '–' : `${Math.round(w.st)}%`}{w.partial ? '*' : ''}</span>
		</span>
	{/if}
{/snippet}
{#snippet win1(r: Row)}{@render winCell(r.win[0])}{/snippet}
{#snippet win2(r: Row)}{@render winCell(r.win[1])}{/snippet}
{#snippet win3(r: Row)}{@render winCell(r.win[2])}{/snippet}
{#snippet win4(r: Row)}{@render winCell(r.win[3])}{/snippet}
{#snippet win5(r: Row)}{@render winCell(r.win[4])}{/snippet}
{#snippet win6(r: Row)}{@render winCell(r.win[5])}{/snippet}

<section class="card overflow-clip">
	<div class="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-3 dark:border-stone-800">
		<div>
			<h2 class="font-semibold">Fast Moving per {byDesign ? 'Design' : dims.map((d) => d.label).join(' & ')} · {MONTH_NAMES[month - 1]} {y}</h2>
			<p class="text-xs text-stone-500">{location} · {num(rows.length)} design pertama kali diterima bulan ini · {num(jmlHabis)} laku 100%{jmlLebih ? ` · ${num(jmlLebih)} di atas 100%` : ''} · status per 10 hari sejak terima · urut qty terjual bulan ini terbanyak</p>
		</div>
	</div>
	<!-- pilihan bulan -->
	<div class="no-print scroll-tabs flex gap-1 overflow-x-auto border-b border-stone-100 px-3 py-2 dark:border-stone-800" role="tablist" aria-label="Bulan fast moving">
		{#each MON as m, i (m)}
			<button
				type="button"
				role="tab"
				aria-selected={month === i + 1}
				disabled={i + 1 > maxMonth}
				title={i + 1 > maxMonth ? 'Belum berjalan' : `${MONTH_NAMES[i]} ${y}`}
				class="shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-40 {month === i + 1 ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900' : 'bg-stone-100 text-stone-600 hover:text-stone-900 dark:bg-stone-800 dark:text-stone-300 dark:hover:text-stone-100'}"
				onclick={() => (closeGroup(), (monthSel = i + 1))}>{m}</button
			>
		{/each}
	</div>

	<!-- tab baris (boleh lebih dari satu) -->
	<div class="no-print flex flex-wrap items-center gap-2 border-b border-stone-100 px-3 py-2 dark:border-stone-800">
		<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Baris fast moving, boleh lebih dari satu">
			{#each DIMS as d (d.key)}
				{@const on = active.includes(d.key)}
				<button
					type="button"
					aria-pressed={on}
					class="h-8 rounded-[10px] px-3 text-sm font-medium whitespace-nowrap transition {on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}"
					onclick={() => toggle(d.key)}>{d.label}</button
				>
			{/each}
		</div>
		{#if pick}
			<span class="inline-flex h-8 items-center gap-1 rounded-full border border-stone-200 pl-3 text-xs dark:border-stone-700">
				{pick.label}
				<button type="button" class="grid size-7 place-items-center rounded-full text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800" aria-label="Kembali ke semua kelompok" onclick={closeGroup}><X class="size-3.5" /></button>
			</span>
		{/if}
	</div>

	{#if error}
		<div class="p-4 text-sm text-rose-600">{error}</div>
	{:else if loading && !data}
		<div class="p-8 text-center text-sm text-stone-500">Memuat fast moving…</div>
	{:else}
		<!-- ganti bulan / tab → tabel dibuat ulang (filter & halaman kembali ke awal) -->
		{#key `${month}|${dimsKey}|${pick?.key ?? ''}`}
			<DataTable
				id="report-penjualan:fastmoving-bulan{dimsKey === DEFAULT.join(',') ? '' : `-${dimsKey}`}"
				rows={shown}
				{columns}
				bind:query
				freeze={Math.min(3, dims.length + 1)}
				selectable={false}
				smallText
				rowKey={(r) => r.id}
				initialSort={{ key: 'rank', dir: 1 }}
				searchPlaceholder="Cari {dims.map((d) => d.label.toLowerCase()).join(', ')}…"
				onrow={byDesign ? openFoto : openGroup}
				exportName="Fast Moving per {dims.map((d) => d.label).join(' ')} {pick ? `${pick.label} ` : ''}{location} {MONTH_NAMES[month - 1]} {y}"
				empty="Tidak ada design yang pertama kali diterima pada {MONTH_NAMES[month - 1]} {y}"
				pageSize={10}
			/>
		{/key}
	{/if}
</section>

<Sheet bind:open={fotoOpen} center title={foto?.design ?? ''} subtitle={foto ? [foto.kat, foto.sub, foto.id].filter((t) => t && t !== '-').join(' · ') : ''}>
	{#if foto}<FotoDesign model={foto.id} name={foto.design} />{/if}
</Sheet>
<p class="no-print mt-2 text-xs text-stone-400">
	Hanya design yang pertama kali diterima toko (nota TERIMA pertama) pada bulan terpilih. Penjualan = nota JUAL + KIRIM MP, tanpa nota batal.
	Peringkat (#) = qty terjual pada bulan terpilih terbanyak{#if asOf} (bulan berjalan: s.d. hari ini){/if}; sama banyak → yang lebih banyak di tgl 1–10, lalu 11–20, 21–akhir, lalu nilai jual; 10 baris per halaman.
	Tab Design, Kategori, Departemen & Tgl Terima boleh dipilih lebih dari satu. Tanpa Design, tabel dirangkum per gabungan pilihan: Stok & Qty dijumlah, Status dari jumlah Qty ÷ jumlah Stok; klik barisnya untuk melihat design di dalamnya. Klik baris design untuk melihat fotonya.
	Kolom 1–10 s.d. 51–60 = hari ke-1–10 s.d. ke-51–60 dihitung dari Tgl Terima (nota TERIMA pertama design di toko = hari 1): Stok = barang tersedia di 10 hari itu (sisa dari periode sebelumnya = diterima − terjual, ditambah yang diterima di 10 hari itu; retur & koreksi tidak dihitung);
	Qty = terjual di 10 hari itu; Status = sell-through 10 hari itu saja = Qty ÷ Stok (* = 10 hari yang masih berjalan, s.d. hari ini; kosong = belum sampai). Diterima / Terjual = sejak terima pertama s.d. hari ini; % Terjual = Terjual ÷ Diterima. Tanda centang hijau di kolom # = laku 100% (semua yang diterima sudah terjual); panah ungu = di atas 100% (terjual lebih banyak dari yang diterima). Persen di baris Total = jumlah terjual ÷ jumlah stok (atau diterima) semua design yang tampil.
	80% atau lebih = Fast, 60%–80% = Mid, di bawah 60% = Slow; "-" bila tidak ada barang tersedia.
</p>
