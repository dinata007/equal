<script lang="ts">
	import type { Snippet } from 'svelte';
	import { BadgeDollarSign, ChevronRight, CircleCheck, ImageOff, Lightbulb, ReceiptText, RotateCcw, Sparkles, TrendingDown, TrendingUp, TriangleAlert } from '@lucide/svelte';
	import KategoriSheet from '#lib/pages/beranda/KategoriSheet.svelte';
	import RekapHutangCustomer from '#lib/pages/beranda/RekapHutangCustomer.svelte';
	import MasukJualStok from '#lib/pages/beranda/MasukJualStok.svelte';
	import PersiapanProduksi from '#lib/pages/beranda/PersiapanProduksi.svelte';
	import { loadProduksi } from '#lib/pages/beranda/produksi.ts';
	import type { ProduksiData } from '#lib/server/produksi.ts';
	import StokKategoriSheet from '#lib/pages/beranda/StokKategoriSheet.svelte';
	import { MAX_DAYS, MIN_DATE, buckets, loadSales, pctChange, payOptions, stats, type Sales } from '#lib/pages/beranda/penjualan.ts';
	import { loadPurchases, type Purchases } from '#lib/pages/beranda/pembelian.ts';
	import { loadStock, type Stock } from '#lib/pages/beranda/stok.ts';
	import { auth } from '#lib/state/auth.svelte.ts';
	import { ApiError, api } from '#lib/util/api.ts';
	import Sheet from '#lib/components/ui/Sheet.svelte';
	import Pager from '#lib/components/ui/Pager.svelte';
	import FotoPanel from '#lib/pages/produk/FotoPanel.svelte';
	import type { Row } from '#lib/domain/types.ts';
	import { addDays, date as fdate, monthStart, money, num, short, today } from '#lib/util/format.ts';
	import { MENU, visibleTree } from '#lib/domain/menu.ts';
	import DateRangePicker from '#lib/components/ui/DateRangePicker.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import Delta from '#lib/components/chart/Delta.svelte';
	import Donut, { type Slice } from '#lib/components/chart/Donut.svelte';
	import Heatmap from '#lib/components/chart/Heatmap.svelte';
	import Sparkline from '#lib/components/chart/Sparkline.svelte';
	import TrendChart, { type TrendPoint } from '#lib/components/chart/TrendChart.svelte';

	const T = today();
	const hour = new Date().getHours();
	const greet = hour < 11 ? 'Selamat pagi' : hour < 15 ? 'Selamat siang' : hour < 18 ? 'Selamat sore' : 'Selamat malam';
	const slot = (i: number) => `var(--viz-${(i % 5) + 1})`;
	const TOP_CUSTOMERS = 7;

	const showSales = $derived(auth.canAny('/toko'));
	const showStock = $derived(auth.canAny('/inventory'));
	// Rekap Hutang Customer: pemegang menu Penjualan toko (sama dengan cek di server rekap-hutang-customer.ts)
	const showDebt = $derived(auth.can('/toko/transaksi/penjualan') || auth.can('/toko/report/penjualan'));

	/* ---------------- filter (berlaku untuk semua angka penjualan di bawahnya) ---------------- */
	let from = $state(monthStart(T));
	let to = $state(T);
	let channel = $state('');
	let payment = $state('');
	/** rincian Total Penjualan per kategori */
	let catOpen = $state(false);
	let stockCatOpen = $state(false);
	let category = $state('');

	const days = (a: string, b: string) => Math.round((+new Date(b + 'T00:00:00') - +new Date(a + 'T00:00:00')) / 864e5) + 1;
	const per = $derived.by(() => {
		// "Bulan ini" dibandingkan dengan bulan lalu s.d. tanggal yang sama; rentang lain dengan rentang sepanjang itu sebelumnya
		if (from === monthStart(T) && to === T) {
			const prevFrom = monthStart(addDays(from, -1));
			const prevEnd = addDays(from, -1);
			const prevTo = addDays(prevFrom, days(from, to) - 1) < prevEnd ? addDays(prevFrom, days(from, to) - 1) : prevEnd;
			return { from, to, prevFrom, prevTo, size: 1, prevLabel: 'Bulan lalu' };
		}
		const n = days(from, to);
		return { from, to, prevFrom: addDays(from, -n), prevTo: addDays(from, -1), size: n <= 62 ? 1 : 7, prevLabel: n === 1 ? 'Hari sebelumnya' : `${n} hari sebelumnya` };
	});

	/* ---------------- data (langsung dari database; dimuat sesuai rentang) ---------------- */
	let data = $state<Sales | null>(null);
	/** bulan berjalan & bulan lalu untuk proyeksi; sama dengan `data` bila rentangnya sudah mencakup */
	let monthData = $state<Sales | null>(null);
	/** stok gudang: saldo awal bulan + mutasi harian (sampai akhir periode; mulai awal bulan dari periode pembanding) */
	let stock = $state<Stock | null>(null);
	let loading = $state(false);
	let error = $state('');
	const lastMonthStart = monthStart(addDays(monthStart(T), -1));
	let seq = 0;
	/** naik tiap Refresh: kartu yang memuat datanya sendiri (persiapan produksi) ikut memuat ulang */
	let refreshN = $state(0);
	async function load(fresh = false) {
		const id = ++seq;
		if (fresh) refreshN++;
		const [f, t] = [per.prevFrom, per.to];
		loading = true;
		error = '';
		try {
			const [main, stk] = await Promise.all([loadSales(f, t, fresh), showStock ? loadStock(monthStart(f), t, fresh) : null]);
			const month = main.covers(lastMonthStart, T) ? main : await loadSales(lastMonthStart, T, fresh);
			if (id !== seq) return; // rentang sudah diganti lagi
			data = main;
			monthData = month;
			stock = stk;
		} catch (e) {
			if (id === seq) error = e instanceof ApiError ? e.message : 'Data penjualan gagal dimuat';
		} finally {
			if (id === seq) loading = false;
		}
	}
	$effect(() => {
		if (showSales) load();
	});
	const updatedAt = $derived(data?.at.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) ?? '');

	const channels = $derived(data?.channels ?? []);
	const customerIds = $derived(new Set((data?.customers ?? []).map((c) => c.id)));
	const customerOptions = $derived([
		...(data?.customers ?? []).map((c) => ({ value: c.id, label: c.name, hint: c.city })),
		...channels
			.filter((c) => !customerIds.has(c.id))
			.map((c) => ({ value: c.id, label: c.name, hint: c.city }))
	]);
	const categories = $derived(data?.categories ?? []);
	const catColor = (c: string) => slot(Math.max(0, categories.indexOf(c)));

	const pick = (from: string, to: string, ch = '', cat = '') => data?.pick(from, to, ch, cat, payment) ?? { rows: [], trx: 0 };
	const cur = $derived(pick(per.from, per.to, channel, category));
	const prev = $derived(pick(per.prevFrom, per.prevTo, channel, category));
	const s = $derived(stats(cur));
	const p = $derived(stats(prev));

	const bs = $derived(buckets(per.from, per.to, per.size));
	const pbs = $derived(buckets(per.prevFrom, per.prevTo, per.size));
	const series = $derived(bs.map((b) => stats(pick(b.from, b.to, channel, category))));
	const prevSeries = $derived(pbs.map((b) => stats(pick(b.from, b.to, channel, category))));

	/* stok gudang akhir periode vs akhir periode pembanding */
	const stockNow = $derived(stock?.level(per.to) ?? null);

	/* bulan berjalan vs bulan lalu (tidak terikat periode; ikut filter channel & kategori) */
	const month = $derived.by(() => {
		if (!monthData) return null;
		const ms = monthStart(T);
		const lastFrom = monthStart(addDays(ms, -1));
		const mtd = stats(monthData.pick(ms, T, channel, category, payment)).sales;
		const last = stats(monthData.pick(lastFrom, addDays(ms, -1), channel, category, payment)).sales;
		const d = new Date(T + 'T00:00:00');
		const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
		const projected = (mtd / d.getDate()) * dim;
		return { mtd, last, projected, pct: last ? (projected / last) * 100 : null, progress: last ? Math.min(100, (mtd / last) * 100) : 0 };
	});

	/* ---------------- tren ---------------- */
	type Metric = 'sales' | 'trx';
	let metric = $state<Metric>('sales');
	const METRICS: { key: Metric; label: string }[] = [
		{ key: 'sales', label: 'Penjualan' },
		{ key: 'trx', label: 'Transaksi' }
	];
	const dShort = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' });
	const dLong = new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
	const dt = (s: string) => new Date(s + 'T00:00:00');
	/* pembanding: periode sebelumnya, atau pembelian (penerimaan barang gudang) pada periode yang sama */
	let compare = $state<'prev' | 'beli'>('prev');
	let purchases = $state<Purchases | null>(null);
	let purchError = $state('');
	$effect(() => {
		if (compare !== 'beli' || !showStock) return;
		const [f, t] = [per.from, per.to];
		purchError = '';
		loadPurchases(f, t)
			.then((p) => (per.from === f && per.to === t ? (purchases = p) : null))
			.catch((e) => (purchError = e instanceof ApiError ? e.message : 'Data pembelian gagal dimuat'));
	});
	const vsBeli = $derived(compare === 'beli' && showStock);
	const purchaseSeries = $derived(purchases && purchases.from === per.from && purchases.to === per.to ? bs.map((b) => purchases!.sum(b.from, b.to, category)) : null);
	const trend = $derived<TrendPoint[]>(
		bs.map((b, i) => ({
			label: dShort.format(dt(b.from)),
			title: per.size === 1 ? dLong.format(dt(b.from)) : `${dShort.format(dt(b.from))} – ${dShort.format(dt(b.to))}`,
			cur: series[i][vsBeli ? 'sales' : metric],
			prev: vsBeli ? (purchaseSeries ? purchaseSeries[i] : null) : prevSeries[i] ? prevSeries[i][metric] : null
		}))
	);
	/** label titik grafik kecil kartu KPI: tanggal (harian) atau awal minggu */
	const sparkLabels = $derived(bs.map((b) => (per.size === 1 ? dShort.format(dt(b.from)) : `${dShort.format(dt(b.from))} – ${dShort.format(dt(b.to))}`)));
	const metricFmt = $derived(metric === 'trx' && !vsBeli ? (v: number) => num(Math.round(v)) + ' trx' : short);
	const purchaseTotal = $derived(purchaseSeries?.reduce((t, v) => t + v, 0) ?? 0);

	/* ---------------- kategori (sumber filter kategori: tetap tampil semua kategori) ---------------- */
	let catMeasure = $state<'amount' | 'qty'>('amount');
	const catSlices = $derived.by<Slice[]>(() => {
		const rows = pick(per.from, per.to, channel).rows;
		return categories.map((c) => ({
			key: c,
			label: c,
			color: catColor(c),
			value: rows.filter((l) => l.cat === c).reduce((t, l) => t + (catMeasure === 'qty' ? l.qty : l.amount), 0)
		}));
	});

	/* ---------------- channel (sumber filter channel: tetap tampil semua channel) ---------------- */
	const chRows = $derived.by(() => {
		const total = stats(pick(per.from, per.to, '', category)).sales;
		return channels
			.map((ch) => {
				const st = stats(pick(per.from, per.to, ch.id, category));
				const ps = stats(pick(per.prevFrom, per.prevTo, ch.id, category));
				return { ...ch, st, growth: pctChange(st.sales, ps.sales), share: total ? (st.sales / total) * 100 : 0 };
			})
			.filter((r) => r.st.sales || r.st.trx)
			.sort((a, b) => b.st.sales - a.st.sales);
	});
	let showAllCustomers = $state(false);
	const visibleCustomerRows = $derived.by(() => {
		if (showAllCustomers) return chRows;
		const top = chRows.slice(0, TOP_CUSTOMERS);
		const selected = chRows.find((r) => r.id === channel);
		return selected && !top.some((r) => r.id === selected.id) ? [...top, selected] : top;
	});

	/* ---------------- pola harian: rata-rata penjualan per hari dalam minggu ---------------- */
	const DOW = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
	let showAllWeeklyCustomers = $state(false);
	const heat = $derived.by(() => {
		const rows = showAllWeeklyCustomers
			? chRows
			: channel
				? chRows.filter((c) => c.id === channel)
				: chRows.slice(0, TOP_CUSTOMERS);
		const salesRows = pick(per.from, per.to, '', category).rows;
		const count = Array(7).fill(0);
		for (let d = per.from; d <= per.to; d = addDays(d, 1)) count[(dt(d).getDay() + 6) % 7]++;
		const values = rows.map((r) => {
			const sums = Array(7).fill(0);
			for (const l of salesRows) if (l.ch === r.id) sums[(dt(l.date).getDay() + 6) % 7] += l.amount;
			return sums.map((v, i) => (count[i] ? v / count[i] : 0));
		});
		return { rows: rows.map((r) => r.name.replace(' / Corporate', '')), values };
	});

	/* ---------------- produk terlaris ---------------- */
	let prodSort = $state<'amount' | 'qty'>('amount');
	/* data per model & atribut produk (/api/produksi): stok sekarang di daftar produk + kartu Persiapan Produksi */
	let produksi = $state.raw<ProduksiData | null>(null);
	let produksiLoading = $state(false);
	let produksiError = $state('');
	let produksiSeq = 0;
	let produksiRefresh = 0;
	$effect(() => {
		if (!showSales) return;
		const [f, t, pf, pt] = [per.from, per.to, per.prevFrom, per.prevTo];
		const fresh = refreshN !== produksiRefresh;
		produksiRefresh = refreshN;
		const my = ++produksiSeq;
		produksiLoading = true;
		produksiError = '';
		loadProduksi(f, t, pf, pt, fresh)
			.then((d) => my === produksiSeq && (produksi = d))
			.catch((e) => my === produksiSeq && (produksiError = e instanceof ApiError ? e.message : 'Analisa produksi gagal dimuat'))
			.finally(() => my === produksiSeq && (produksiLoading = false));
	});
	/** data per kode model: stok sekarang (toko EQUALTREV, akhir periode), tgl pertama diterima & tgl jual terakhir */
	const modelInfo = $derived(new Map((produksi?.models ?? []).map((m) => [m[0], m])));
	/** lama hari dari tgl pertama barang diterima toko s.d. tgl jual terakhir; null bila salah satu tidak ada */
	const lifeOf = (terima: string | null, jual: string | null) => (terima && jual && jual >= terima ? days(terima, jual) - 1 : null);

	/** produk yang terjual pada periode & filter ini, urut terbesar */
	const soldProducts = $derived.by(() => {
		const m = new Map<string, { cat: string; qty: number; amount: number }>();
		for (const l of cur.rows) {
			const r = m.get(l.item) ?? { cat: l.cat, qty: 0, amount: 0 };
			r.qty += l.qty;
			r.amount += l.amount;
			m.set(l.item, r);
		}
		return [...m.entries()]
			.map(([name, r]) => {
				const model = data?.models[name] ?? '';
				const info = modelInfo.get(model);
				const stock = produksi ? (info?.[5] ?? 0) : null;
				const terima = info?.[6] ?? null;
				const lastSale = info?.[7] ?? null;
				return { name, ...r, model, stock, terima, lastSale, life: lifeOf(terima, lastSale), design: info?.[8] ?? '', short: info?.[9] ?? '' };
			})
			.filter((r) => r[prodSort] > 0)
			.sort((a, b) => b[prodSort] - a[prodSort]);
	});
	type ProdRow = { name: string; cat: string; qty: number; amount: number; model: string; stock: number | null; terima: string | null; lastSale: string | null; life: number | null; design: string; short: string; bar: number };
	const withBar = (rows: (typeof soldProducts)[number][]): ProdRow[] => {
		const max = Math.max(1, ...rows.map((r) => r[prodSort]));
		return rows.map((r) => ({ ...r, bar: (r[prodSort] / max) * 100 }));
	};
	const PROD_LIMIT = 50;
	let prodTab = $state<'top' | 'bottom'>('top');
	/* tab kategori di kartu produk: '' = semua; kategori yang tidak ada di daftar dianggap semua */
	let prodKatSel = $state('');
	/** pilihan tab kategori: kategori yang ada di daftar terlaris / tidak terlaris, urut penjualan / stok terbesar */
	const prodKats = $derived.by(() => {
		const m = new Map<string, number>();
		if (prodTab === 'top') for (const r of soldProducts) m.set(r.cat, (m.get(r.cat) ?? 0) + r[prodSort]);
		else for (const x of produksi?.models ?? []) if (x[5] > 0 && (!category || x[2] === category)) m.set(x[2], (m.get(x[2]) ?? 0) + x[5]);
		return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
	});
	const prodKat = $derived(prodKats.includes(prodKatSel) ? prodKatSel : '');
	/** 50 terlaris (dalam kategori tab terpilih) */
	const topProducts = $derived(withBar(soldProducts.filter((r) => !prodKat || r.cat === prodKat).slice(0, PROD_LIMIT)));
	/**
	 * 50 tidak terlaris: model yang MASIH ADA STOKNYA di toko EQUALTREV, terjual paling sedikit dulu (termasuk yang tidak
	 * terjual sama sekali), lalu stok terbanyak. Ikut filter kategori; tidak ikut filter customer & jenis bayar (stok milik toko).
	 */
	const bottomProducts = $derived.by<ProdRow[]>(() => {
		const rows = (produksi?.models ?? [])
			.filter((m) => m[5] > 0 && (!category || m[2] === category) && (!prodKat || m[2] === prodKat))
			.map(([model, name, cat, qty, amount, stock, terima, lastSale, design, short]) => ({ name, cat, qty, amount, model, stock, terima, lastSale, life: lifeOf(terima, lastSale), design, short }))
			.sort((a, b) => a[prodSort] - b[prodSort] || b.stock - a.stock)
			.slice(0, PROD_LIMIT);
		const max = Math.max(1, ...rows.map((r) => r.stock));
		return rows.map((r) => ({ ...r, bar: (r.stock / max) * 100 }));
	});
	const stockedCount = $derived((produksi?.models ?? []).filter((m) => m[5] > 0 && (!category || m[2] === category) && (!prodKat || m[2] === prodKat)).length);
	const unsoldCount = $derived((produksi?.models ?? []).filter((m) => m[5] > 0 && m[3] <= 0 && (!category || m[2] === category) && (!prodKat || m[2] === prodKat)).length);
	/** jumlah produk terjual di kategori tab terpilih */
	const soldCount = $derived(prodKat ? soldProducts.filter((r) => r.cat === prodKat).length : soldProducts.length);
	const prodList = $derived(prodTab === 'top' ? topProducts : bottomProducts);
	/* 10 per halaman, pilihan nomor halaman di bawah daftar */
	const PROD_PAGE = 10;
	let prodPage = $state(0);
	const prodPages = $derived(Math.max(1, Math.ceil(prodList.length / PROD_PAGE)));
	const prodCurPage = $derived(Math.min(prodPage, prodPages - 1));
	const prodStart = $derived(prodCurPage * PROD_PAGE);
	$effect(() => {
		void prodTab;
		void prodSort;
		void prodKat;
		prodPage = 0;
	});

	/* foto produk (folder PRODUK_FOTO_DIR): hanya untuk pengguna dengan akses menu Produk */
	const canFoto = $derived(auth.can('/inventory/master/produk'));
	let fotoCounts = $state.raw<Record<string, number>>({});
	$effect(() => {
		if (!showSales || !canFoto) return;
		api<{ counts: Record<string, number> }>('/api/produk-foto')
			.then((r) => (fotoCounts = r.counts))
			.catch(() => {});
	});
	const hasFoto = (model: string) => !!model && (fotoCounts[model] ?? 0) > 0;
	let fotoOpen = $state(false);
	let fotoProduk = $state.raw<{ model: Row; name: string } | null>(null);
	function openFoto(name: string, model: string) {
		fotoProduk = { model: { id: model, model_id: model }, name };
		fotoOpen = true;
	}

	/* ---------------- insight otomatis ---------------- */
	const insights = $derived.by(() => {
		const out: { tone: 'up' | 'down' | 'info'; lead: string; text: string; note: string }[] = [];
		if (!cur.rows.length) return out;
		const g = chRows.filter((r) => r.growth != null && r.st.sales > 0 && (!channel || r.id === channel)).sort((a, b) => Math.abs(b.growth!) - Math.abs(a.growth!))[0];
		if (g) out.push({ tone: g.growth! >= 0 ? 'up' : 'down', lead: `${g.name} ${g.growth! >= 0 ? 'naik' : 'turun'} ${num(Math.round(Math.abs(g.growth!)))}%`, text: `vs ${per.prevLabel.toLowerCase()} · ${short(g.st.sales)}`, note: 'Customer dengan perubahan penjualan terbesar (naik atau turun) dibanding periode pembanding.' });
		const cat = [...catSlices].sort((a, b) => b.value - a.value)[0];
		const catTotal = catSlices.reduce((t, c) => t + c.value, 0);
		if (cat?.value && !category) out.push({ tone: 'info', lead: `${cat.label} menyumbang ${num(Math.round((cat.value / catTotal) * 100))}%`, text: `${catMeasure === 'qty' ? 'qty' : 'nilai'} penjualan periode ini`, note: 'Kategori dengan porsi terbesar di kartu Penjualan per Kategori.' });
		const dowTotals = DOW.map((_, i) => heat.values.reduce((t, r) => t + r[i], 0));
		const best = dowTotals.indexOf(Math.max(...dowTotals));
		if (dowTotals[best] > 0) out.push({ tone: 'info', lead: `${['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'][best]} paling ramai`, text: `rata-rata ${short(dowTotals[best])} per hari`, note: 'Hari dengan rata-rata penjualan tertinggi, dijumlah dari customer di kartu Pola Penjualan Mingguan.' });
		const top = soldProducts[0]; // terlaris semua kategori (tidak ikut tab kategori kartu produk)
		if (top) out.push({ tone: 'info', lead: `${top.name} terlaris`, text: `${num(top.qty)} pcs · ${short(top.amount)}`, note: 'Produk teratas di daftar Produk Terlaris (urutan Nilai/Qty sesuai pilihan di sana).' });
		return out.slice(0, 4);
	});

	/* ---------------- analisa total penjualan (popup Analisa Total Penjualan, tab Analisa; ikut filter) ---------------- */
	type Note = { tone: 'up' | 'down' | 'info'; lead: string; text: string };
	const pctText = (v: number) => `${num(Math.round(Math.abs(v) * 10) / 10)}%`;
	const signed = (v: number | null) => (v == null ? '' : `${v >= 0 ? '+' : '−'}${pctText(v)}`);
	const bucketText = (i: number) => (per.size === 1 ? dLong.format(dt(bs[i].from)) : `${dShort.format(dt(bs[i].from))} – ${dShort.format(dt(bs[i].to))}`);
	const analysis = $derived.by<Note[]>(() => {
		const out: Note[] = [];
		if (!s.sales && !p.sales) return out;
		const prevName = per.prevLabel.toLowerCase();

		// 1. total vs pembanding
		const change = pctChange(s.sales, p.sales);
		const diff = s.sales - p.sales;
		if (change == null) out.push({ tone: 'info', lead: `Total ${short(s.sales)}`, text: `— belum ada penjualan pada ${prevName} untuk dibandingkan.` });
		else if (Math.abs(change) < 1) out.push({ tone: 'info', lead: `Stabil di ${short(s.sales)}`, text: `— hampir sama dengan ${prevName} (${short(p.sales)}).` });
		else
			out.push({
				tone: diff >= 0 ? 'up' : 'down',
				lead: `${diff >= 0 ? 'Naik' : 'Turun'} ${pctText(change)} (${diff >= 0 ? '+' : '−'}${short(Math.abs(diff))})`,
				text: `dari ${short(p.sales)} pada ${prevName} menjadi ${short(s.sales)}.`
			});

		// 2. penyebab: jumlah transaksi vs nilai per transaksi
		if (s.trx) {
			const avg = s.sales / s.trx;
			const pAvg = p.trx ? p.sales / p.trx : 0;
			const trxChange = pctChange(s.trx, p.trx);
			const avgChange = pctChange(avg, pAvg);
			const detail = `${num(s.trx)} transaksi${trxChange != null ? ` (${signed(trxChange)})` : ''}, rata-rata ${short(avg)} per transaksi${avgChange != null ? ` (${signed(avgChange)})` : ''}.`;
			const lead =
				change == null || trxChange == null || avgChange == null || Math.abs(change) < 1
					? 'Transaksi:'
					: Math.abs(trxChange) >= Math.abs(avgChange)
						? `Terutama karena jumlah transaksi ${trxChange >= 0 ? 'naik' : 'turun'}:`
						: `Terutama karena nilai per transaksi ${avgChange >= 0 ? 'naik' : 'turun'}:`;
			out.push({ tone: 'info', lead, text: detail });
		}

		// 3. rata-rata harian & hari aktif
		const nDays = days(per.from, per.to);
		const active = per.size === 1 ? series.filter((x) => x.sales > 0).length : 0;
		if (nDays > 1)
			out.push({
				tone: 'info',
				lead: `Rata-rata ${short(s.sales / nDays)} per hari`,
				text: per.size === 1 ? `— ada penjualan di ${num(active)} dari ${num(nDays)} hari.` : `selama ${num(nDays)} hari.`
			});

		// 4. tertinggi & terendah
		const idx = series.map((x, i) => [x.sales, i] as const).filter(([v]) => v > 0);
		if (idx.length > 1) {
			const hi = idx.reduce((a, b) => (b[0] > a[0] ? b : a));
			const lo = idx.reduce((a, b) => (b[0] < a[0] ? b : a));
			out.push({ tone: 'info', lead: `Tertinggi ${bucketText(hi[1])}`, text: `(${short(hi[0])}), terendah ${bucketText(lo[1])} (${short(lo[0])}).` });
		}

		// 5. arah tren dalam periode: paruh awal vs paruh akhir
		if (series.length >= 4) {
			const half = Math.floor(series.length / 2);
			const sum = (xs: typeof series) => xs.reduce((t, x) => t + x.sales, 0) / Math.max(1, xs.length);
			const a = sum(series.slice(0, half));
			const b = sum(series.slice(series.length - half));
			const t = pctChange(b, a);
			if (t != null && Math.abs(t) >= 5)
				out.push({ tone: t >= 0 ? 'up' : 'down', lead: `Tren ${t >= 0 ? 'menguat' : 'melemah'}`, text: `— paruh akhir periode ${pctText(t)} ${t >= 0 ? 'lebih tinggi' : 'lebih rendah'} dari paruh awal.` });
			else if (t != null) out.push({ tone: 'info', lead: 'Tren stabil', text: '— paruh awal dan akhir periode relatif sama.' });
		}

		// 6. kontribusi customer terbesar
		const topCh = chRows[0];
		if (!channel && topCh && chRows.length > 1 && topCh.share >= 1)
			out.push({ tone: 'info', lead: `${topCh.name} menyumbang ${pctText(topCh.share)}`, text: `dari total penjualan (${short(topCh.st.sales)}).` });

		// 7. proyeksi akhir bulan (periode bulan berjalan)
		if (from === monthStart(T) && to === T && month?.projected) {
			const vsLast = month.last ? pctChange(month.projected, month.last) : null;
			out.push({
				tone: vsLast == null ? 'info' : vsLast >= 0 ? 'up' : 'down',
				lead: `Proyeksi akhir bulan ${short(month.projected)}`,
				text: vsLast == null ? 'dengan laju harian saat ini.' : `— ${pctText(vsLast)} ${vsLast >= 0 ? 'di atas' : 'di bawah'} bulan lalu (${short(month.last)}).`
			});
		}
		return out;
	});

	/* ---------------- permasalahan & solusi total penjualan (tab di popup Analisa Total Penjualan; ikut filter) ---------------- */
	type Issue = { level: 'high' | 'medium'; lead: string; text: string; fix: string[] };
	const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
	const problems = $derived.by<Issue[]>(() => {
		const out: Issue[] = [];
		if (!s.sales && !p.sales) return out;
		const prevName = per.prevLabel.toLowerCase();
		const lvl = (v: number, high: number): Issue['level'] => (Math.abs(v) >= high ? 'high' : 'medium');

		// 1. total turun
		const change = pctChange(s.sales, p.sales);
		if (change != null && change <= -5)
			out.push({
				level: lvl(change, 20),
				lead: `Penjualan turun ${pctText(change)}`,
				text: `dibanding ${prevName} (${short(p.sales)} → ${short(s.sales)}).`,
				fix: [
					`Kejar selisih ${short(p.sales - s.sales)}: lihat kategori & customer yang turun paling besar (klik kartu ini untuk rincian kategori).`,
					'Hubungi customer langganan yang belum belanja di periode ini.',
					'Pastikan stok produk laris tersedia di toko.'
				]
			});

		// 2. jumlah transaksi turun
		const trxChange = pctChange(s.trx, p.trx);
		if (trxChange != null && trxChange <= -10)
			out.push({
				level: lvl(trxChange, 30),
				lead: `Jumlah transaksi turun ${pctText(trxChange)}`,
				text: `(${num(p.trx)} → ${num(s.trx)} transaksi).`,
				fix: ['Tingkatkan jumlah pembeli: promo yang menarik kunjungan dan info produk baru ke customer.', 'Follow-up customer yang biasanya rutin belanja tapi belum bertransaksi.']
			});

		// 3. nilai per transaksi turun
		const avgNow = s.trx ? s.sales / s.trx : 0;
		const avgPrev = p.trx ? p.sales / p.trx : 0;
		const avgChange = s.trx && p.trx ? pctChange(avgNow, avgPrev) : null;
		if (avgChange != null && avgChange <= -10)
			out.push({
				level: lvl(avgChange, 30),
				lead: `Nilai per transaksi turun ${pctText(avgChange)}`,
				text: `(${short(avgPrev)} → ${short(avgNow)}) — pembeli belanja lebih sedikit per nota.`,
				fix: [
					`Dorong pembelian lebih besar per nota: paket bundling, diskon minimal belanja, atau harga grosir bertingkat.`,
					`Bila nilai per nota kembali ke ${short(avgPrev)}, penjualan periode ini setara ${short(avgPrev * s.trx)} (+${short(avgPrev * s.trx - s.sales)}).`
				]
			});

		// 4–5. jenis bayar: masih BOOKING / dijual kredit (tidak relevan bila difilter jenis bayar)
		if (!payment && s.sales > 0) {
			const byPay = new Map<string, number>();
			for (const r of cur.rows) byPay.set(r.payment.toUpperCase(), (byPay.get(r.payment.toUpperCase()) ?? 0) + r.amount);
			const booking = byPay.get('BOOKING') ?? 0;
			const utang = byPay.get('UTANG') ?? 0;
			const bShare = (booking / s.sales) * 100;
			const uShare = (utang / s.sales) * 100;
			if (bShare >= 20)
				out.push({
					level: lvl(bShare, 50),
					lead: `${pctText(bShare)} penjualan masih BOOKING`,
					text: `(${short(booking)}) — belum menjadi penjualan yang dibayar.`,
					fix: [
						`Follow-up booking senilai ${short(booking)} agar segera dibayar atau diproses.`,
						'Tetapkan batas waktu booking dan batalkan booking yang kedaluwarsa agar stok tidak tertahan.'
					]
				});
			if (uShare >= 30)
				out.push({
					level: lvl(uShare, 60),
					lead: `${pctText(uShare)} dijual kredit (HUTANG)`,
					text: `(${short(utang)}) — menambah piutang customer, perlu dipantau penagihannya.`,
					fix: [
						'Tagih piutang yang jatuh tempo — lihat daftarnya di Rekap Hutang Customer di dashboard ini.',
						'Batasi penjualan kredit untuk customer yang sisa hutangnya besar.',
						'Tawarkan potongan untuk pembayaran tunai / transfer langsung.'
					]
				});
		}

		// 6. hari tanpa penjualan (hari libur rutin — hari yang kosong di ≥ 75% kemunculannya dalam periode — tidak dihitung)
		if (per.size === 1 && series.length >= 7) {
			const dow = (i: number) => dt(bs[i].from).getDay();
			const closed = new Set<number>();
			for (let d = 0; d < 7; d++) {
				const idx = bs.map((_, i) => i).filter((i) => dow(i) === d);
				if (idx.length >= 2 && idx.filter((i) => series[i].sales <= 0).length / idx.length >= 0.75) closed.add(d);
			}
			const empty = bs.map((_, i) => i).filter((i) => series[i].sales <= 0 && !closed.has(dow(i)) && bs[i].from <= T);
			if (empty.length) {
				const list = empty.slice(0, 4).map((i) => dShort.format(dt(bs[i].from))).join(', ') + (empty.length > 4 ? `, +${empty.length - 4} lagi` : '');
				const closedText = closed.size ? ` (di luar hari ${[...closed].map((d) => DAY_NAMES[d]).join(' & ')} yang biasanya libur)` : '';
				const daily = s.sales / Math.max(1, series.filter((x) => x.sales > 0).length);
				out.push({
					level: empty.length >= 3 ? 'high' : 'medium',
					lead: `${num(empty.length)} hari kerja tanpa penjualan`,
					text: `${closedText}: ${list}.`,
					fix: [
						`Cek apakah toko buka pada tanggal ${list} atau transaksinya belum diinput.`,
						`Pastikan penjualan diinput setiap hari. Satu hari penjualan rata-rata bernilai sekitar ${short(daily)}.`
					]
				});
			}
		}

		// 7. bergantung pada satu hari
		const vals = series.map((x) => x.sales);
		const hiIdx = vals.indexOf(Math.max(...vals));
		const hiShare = s.sales ? (vals[hiIdx] / s.sales) * 100 : 0;
		if (series.length >= 7 && hiShare >= 20)
			out.push({
				level: 'medium',
				lead: `Bergantung pada ${per.size === 1 ? 'satu hari' : 'satu minggu'}`,
				text: `— ${bucketText(hiIdx)} saja menyumbang ${pctText(hiShare)} dari total.`,
				fix: [`Cek transaksi ${bucketText(hiIdx)}: bila order borongan, jadwalkan follow-up rutin ke customer tersebut.`, 'Buat promo di hari-hari sepi agar penjualan lebih merata.']
			});

		// 8. bergantung pada satu customer
		const topCh = chRows[0];
		if (!channel && topCh && chRows.length > 1 && topCh.share >= 40)
			out.push({
				level: lvl(topCh.share, 60),
				lead: `Bergantung pada ${topCh.name}`,
				text: `— menyumbang ${pctText(topCh.share)} dari total penjualan.`,
				fix: [`Jaga hubungan dengan ${topCh.name}, tapi tambah customer grosir lain agar risiko tidak terpusat.`, 'Aktifkan kembali customer lama yang sudah jarang belanja.']
			});

		// 9. tren melemah dalam periode
		if (series.length >= 4) {
			const half = Math.floor(series.length / 2);
			const mean = (xs: typeof series) => xs.reduce((t, x) => t + x.sales, 0) / Math.max(1, xs.length);
			const t = pctChange(mean(series.slice(series.length - half)), mean(series.slice(0, half)));
			if (t != null && t <= -10)
				out.push({
					level: lvl(t, 30),
					lead: 'Penjualan melemah di akhir periode',
					text: `— paruh akhir ${pctText(t)} lebih rendah dari paruh awal.`,
					fix: ['Cari penyebab penurunan di paruh akhir (stok habis, harga, atau customer besar berhenti order).', 'Siapkan promo atau follow-up customer untuk mendorong penjualan pekan berikutnya.']
				});
		}

		// 10. proyeksi di bawah bulan lalu
		if (from === monthStart(T) && to === T && month?.projected && month.last) {
			const v = pctChange(month.projected, month.last)!;
			if (v < 0) {
				const d = new Date(T + 'T00:00:00');
				const left = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() - d.getDate();
				out.push({
					level: lvl(v, 20),
					lead: `Proyeksi akhir bulan ${pctText(v)} di bawah bulan lalu`,
					text: `(${short(month.projected)} vs ${short(month.last)}).`,
					fix: [
						left > 0
							? `Untuk menyamai bulan lalu, perlu sekitar ${short((month.last - month.mtd) / left)} per hari di ${num(left)} hari tersisa (saat ini rata-rata ${short(month.mtd / d.getDate())} per hari).`
							: `Bulan ini ditutup ${short(month.last - month.mtd)} di bawah bulan lalu; susun target & promo untuk bulan depan.`
					]
				});
			}
		}

		// 11. kategori yang turun tajam
		if (!category && p.sales > 0) {
			const byCat = (rows: typeof cur.rows) => rows.reduce((m, r) => m.set(r.cat, (m.get(r.cat) ?? 0) + r.amount), new Map<string, number>());
			const now = byCat(cur.rows);
			const before = byCat(prev.rows);
			const drops = [...before]
				.filter(([, v]) => v / p.sales >= 0.05)
				.map(([c, v]) => ({ c, v, n: now.get(c) ?? 0, ch: pctChange(now.get(c) ?? 0, v)! }))
				.filter((x) => x.ch <= -25)
				.sort((a, b) => b.v - b.n - (a.v - a.n))
				.slice(0, 2);
			for (const d of drops)
				out.push({
					level: lvl(d.ch, 50),
					lead: `Kategori ${d.c} turun ${pctText(d.ch)}`,
					text: `(${short(d.v)} → ${short(d.n)}).`,
					fix: [`Cek stok, harga, dan model terbaru kategori ${d.c}; tampilkan & promosikan kembali produk terlarisnya.`]
				});
		}

		return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'high' ? -1 : 1)).slice(0, 6);
	});
	/* ---------------- analisa, permasalahan & solusi stok toko (popup dari kartu Stok Toko) ---------------- */
	/** stok akhir periode + penjualan periode yang sama (semua customer & jenis bayar), per kategori */
	const stockBase = $derived.by(() => {
		if (!stockNow || !stock || !data) return null;
		const rows = data.pick(per.from, per.to, '', '', '').rows;
		const byCat = new Map<string, number>();
		let soldQty = 0;
		let soldAmt = 0;
		for (const r of rows) {
			soldQty += r.qty;
			soldAmt += r.amount;
			byCat.set(r.cat, (byCat.get(r.cat) ?? 0) + r.qty);
		}
		const nDays = days(per.from, per.to);
		const daily = soldQty / nDays;
		const cats = stock.categories.map((c) => {
			const sold = byCat.get(c.name) ?? 0;
			return { ...c, sold, cover: sold > 0 ? c.qty / (sold / nDays) : null };
		});
		return { soldQty, soldAmt, nDays, daily, cover: daily > 0 ? stockNow.qty / daily : null, cats };
	});
	const dayText = (n: number) => `±${num(Math.round(n))} hari`;
	const stockAnalysis = $derived.by<Note[]>(() => {
		const out: Note[] = [];
		const b = stockBase;
		if (!b || !stockNow) return out;
		out.push({ tone: 'info', lead: `Stok ${num(stockNow.qty)} pcs senilai ${short(stockNow.nilai)}`, text: `di toko EQUALTREV per ${fdate(per.to)} (nilai = qty × harga beli).` });
		if (b.cover != null)
			out.push({
				tone: b.cover > 90 || b.cover < 14 ? 'down' : 'up',
				lead: `Cukup untuk ${dayText(b.cover)} penjualan`,
				text: `— rata-rata terjual ${num(Math.round(b.daily * 10) / 10)} pcs per hari selama ${num(b.nDays)} hari terakhir.`
			});
		else out.push({ tone: 'down', lead: 'Belum ada barang terjual', text: 'pada periode ini, jadi daya tahan stok belum bisa dihitung.' });
		if (b.soldQty + stockNow.qty > 0) {
			const st = (b.soldQty / (b.soldQty + Math.max(0, stockNow.qty))) * 100;
			out.push({ tone: 'info', lead: `${pctText(st)} barang terjual`, text: `dari barang yang tersedia (${num(b.soldQty)} pcs terjual, ${num(stockNow.qty)} pcs tersisa).` });
		}
		if (b.soldAmt > 0) out.push({ tone: 'info', lead: `Nilai stok ${num(Math.round((stockNow.nilai / b.soldAmt) * 10) / 10)}× penjualan periode ini`, text: `(${short(stockNow.nilai)} vs ${short(b.soldAmt)}).` });
		const top = b.cats.filter((c) => c.nilai > 0).sort((x, y) => y.nilai - x.nilai)[0];
		if (top && stockNow.nilai > 0) out.push({ tone: 'info', lead: `${top.name} paling banyak di stok`, text: `— ${pctText((top.nilai / stockNow.nilai) * 100)} dari nilai stok (${num(top.qty)} pcs).` });
		const fast = b.cats.filter((c) => c.sold > 0 && c.qty > 0).sort((x, y) => y.sold / (y.sold + y.qty) - x.sold / (x.sold + x.qty))[0];
		if (fast && fast !== top) out.push({ tone: 'up', lead: `${fast.name} paling cepat laku`, text: `— ${num(fast.sold)} pcs terjual, sisa ${num(fast.qty)} pcs${fast.cover != null ? ` (${dayText(fast.cover)})` : ''}.` });
		return out;
	});
	const stockProblems = $derived.by<Issue[]>(() => {
		const out: Issue[] = [];
		const b = stockBase;
		if (!b || !stockNow) return out;
		const names = (xs: { name: string }[], n = 3) => xs.slice(0, n).map((x) => x.name).join(', ') + (xs.length > n ? `, +${xs.length - n} lagi` : '');

		// stok minus = mutasi belum/salah input
		const minus = b.cats.filter((c) => c.qty < 0).sort((x, y) => x.qty - y.qty);
		if (minus.length || stockNow.qty < 0)
			out.push({
				level: 'high',
				lead: minus.length ? `Stok minus di ${num(minus.length)} kategori` : 'Total stok minus',
				text: minus.length ? `: ${minus.slice(0, 3).map((c) => `${c.name} (${num(c.qty)} pcs)`).join(', ')}${minus.length > 3 ? `, +${minus.length - 3} lagi` : ''}.` : `(${num(stockNow.qty)} pcs).`,
				fix: ['Cek transaksi terima barang, retur, dan penjualan kategori tersebut yang belum atau salah diinput.', 'Lakukan stok opname untuk mencocokkan stok di sistem dengan stok fisik.']
			});

		// tidak ada penjualan sama sekali
		if (b.soldQty <= 0 && stockNow.qty > 0)
			out.push({
				level: 'high',
				lead: 'Stok tidak bergerak',
				text: `— ${num(stockNow.qty)} pcs (${short(stockNow.nilai)}) tanpa penjualan selama ${num(b.nDays)} hari.`,
				fix: ['Pastikan penjualan toko sudah diinput.', 'Bila memang tidak ada penjualan: buat promo dan evaluasi produk yang dipajang.']
			});

		// stok berlebih / menipis
		if (b.cover != null && b.cover > 90) {
			const big = b.cats.filter((c) => c.nilai > 0).sort((x, y) => y.nilai - x.nilai);
			out.push({
				level: b.cover > 180 ? 'high' : 'medium',
				lead: `Stok berlebih (${dayText(b.cover)})`,
				text: `— jauh di atas kebutuhan penjualan ${num(Math.round(b.daily * 10) / 10)} pcs per hari; modal tertahan ${short(stockNow.nilai)}.`,
				fix: [
					'Tahan atau kurangi kiriman barang baru ke toko sampai stok turun.',
					`Adakan promo/diskon untuk kategori dengan stok terbesar: ${names(big)}.`,
					'Pindahkan sebagian stok ke channel lain (mis. toko online) atau retur ke gudang.'
				]
			});
		} else if (b.cover != null && b.cover < 14) {
			const urgent = b.cats.filter((c) => c.cover != null && c.qty >= 0).sort((x, y) => (x.cover ?? 0) - (y.cover ?? 0));
			out.push({
				level: b.cover < 7 ? 'high' : 'medium',
				lead: `Stok menipis (${dayText(b.cover)})`,
				text: '— berisiko kehabisan barang sebelum kiriman berikutnya.',
				fix: ['Segera kirim atau beli ulang produk yang laris.', `Dahulukan kategori yang paling cepat habis: ${names(urgent)}.`]
			});
		}

		// kategori tidak laku
		const dead = b.cats.filter((c) => c.qty > 0 && c.sold <= 0 && stockNow.nilai > 0 && c.nilai / stockNow.nilai >= 0.02).sort((x, y) => y.nilai - x.nilai);
		if (dead.length) {
			const v = dead.reduce((t, c) => t + c.nilai, 0);
			const share = stockNow.nilai > 0 ? (v / stockNow.nilai) * 100 : 0;
			out.push({
				level: share >= 20 ? 'high' : 'medium',
				lead: `${num(dead.length)} kategori tidak laku`,
				text: `— tidak terjual sama sekali periode ini: ${names(dead)} (${short(v)}, ${pctText(share)} nilai stok).`,
				fix: [`Buat promo atau bundling untuk ${names(dead, 2)}.`, 'Pertimbangkan retur ke gudang / supplier atau pindah ke toko lain.', 'Kurangi pembelian kategori tersebut sampai stoknya berkurang.']
			});
		}

		// kategori hampir habis
		const low = b.cats.filter((c) => c.cover != null && c.qty >= 0 && c.cover < 7).sort((x, y) => (x.cover ?? 0) - (y.cover ?? 0));
		if (low.length && !(b.cover != null && b.cover < 14))
			out.push({
				level: 'medium',
				lead: `${num(low.length)} kategori hampir habis`,
				text: `: ${low.slice(0, 3).map((c) => `${c.name} (${dayText(c.cover!)})`).join(', ')}${low.length > 3 ? `, +${low.length - 3} lagi` : ''}.`,
				fix: [`Kirim ulang ${names(low, 2)} lebih dulu sebelum stoknya kosong.`]
			});

		// perputaran lambat
		if (b.soldQty > 0 && stockNow.qty > 0) {
			const st = (b.soldQty / (b.soldQty + stockNow.qty)) * 100;
			if (st < 10)
				out.push({
					level: 'medium',
					lead: 'Perputaran stok lambat',
					text: `— hanya ${pctText(st)} barang tersedia yang terjual periode ini.`,
					fix: ['Fokuskan pajangan & promosi pada produk yang laku.', 'Evaluasi model / ukuran yang jarang terjual sebelum memesan lagi.']
				});
		}
		return out.sort((x, y) => (x.level === y.level ? 0 : x.level === 'high' ? -1 : 1)).slice(0, 6);
	});

	/** bagian yang dibuka di popup (tombol Analisa / Permasalahan / Solusi di kartu Total Penjualan & Stok Toko) */
	type SalesTab = 'analisa' | 'masalah' | 'solusi';
	const SALES_TABS: { k: SalesTab; l: string }[] = [
		{ k: 'analisa', l: 'Analisa' },
		{ k: 'masalah', l: 'Permasalahan' },
		{ k: 'solusi', l: 'Solusi' }
	];
	type InsightKind = 'sales' | 'stock';
	const INSIGHT_TITLES: Record<InsightKind, Record<SalesTab, string>> = {
		sales: { analisa: 'Analisa Total Penjualan', masalah: 'Permasalahan Penjualan', solusi: 'Solusi Penjualan' },
		stock: { analisa: 'Analisa Stok Toko', masalah: 'Permasalahan Stok Toko', solusi: 'Solusi Stok Toko' }
	};
	let insightKind = $state<InsightKind>('sales');
	const iNotes = $derived(insightKind === 'sales' ? analysis : stockAnalysis);
	const iIssues = $derived(insightKind === 'sales' ? problems : stockProblems);
	let salesTab = $state<SalesTab>('analisa');
	/** popup Analisa Total Penjualan (klik kartu Total Penjualan) */
	let salesOpen = $state(false);
	function openInsight(kind: InsightKind, k: SalesTab) {
		insightKind = kind;
		salesTab = k;
		salesOpen = true;
	}

	const modules = $derived(visibleTree(MENU, (pth) => auth.can(pth)));
	const filtered = $derived(!!channel || !!category || !!payment);
	const shortDate = (s: string) => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(s + 'T00:00:00')).replace(/\./g, '');
	const periodText = $derived(`${shortDate(per.from)} s/d ${shortDate(per.to)}`);
	const prevPeriodText = $derived(`${shortDate(per.prevFrom)} s/d ${shortDate(per.prevTo)}`);
</script>

<svelte:head><title>Dashboard · Equaltrev</title></svelte:head>

{#snippet seg<K extends string>(opts: { key: K; label: string }[], value: K, set: (k: K) => void, label: string)}
	<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label={label}>
		{#each opts as o (o.key)}
			<button
				type="button"
				class="h-8 rounded-[10px] px-3 text-sm font-medium whitespace-nowrap transition {value === o.key
					? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100'
					: 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}"
				aria-pressed={value === o.key}
				onclick={() => set(o.key)}>{o.label}</button
			>
		{/each}
	</div>
{/snippet}

{#snippet kpi(icon: typeof ReceiptText, color: string, label: string, value: string, full: string, delta: number | null, spark: number[], foot?: string, upGood = true, onclick?: () => void, subtext?: string, action = 'Detail', extra?: Snippet, sparkFmt?: (v: number) => string, sparkPrev?: number[], note?: string)}
	{@const Icon = icon}
	{#if extra}<div class="card flex min-w-0 flex-col overflow-hidden">{@render kpiBody()}{@render extra()}</div>{:else}{@render kpiBody()}{/if}
	{#snippet kpiBody()}
	<!-- svelte-ignore a11y_no_static_element_interactions (menjadi <button> bila onclick ada) -->
	<svelte:element
		this={onclick ? 'button' : 'div'}
		type={onclick ? 'button' : undefined}
		{onclick}
		class="{extra ? 'flex-1' : 'card'} relative flex min-w-0 flex-col overflow-hidden p-3.5 sm:p-4 {onclick ? `w-full cursor-pointer text-left transition focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:outline-none ${extra ? 'hover:bg-stone-50/70 dark:hover:bg-stone-800/30' : 'hover:border-stone-300 hover:shadow-md dark:hover:border-stone-600'}` : ''}"
	>
		<div class="flex items-start gap-3">
			<span class="hidden size-10 shrink-0 place-items-center rounded-xl sm:grid" style="background:color-mix(in oklab, {color} 13%, transparent);color:{color}"><Icon class="size-5" /></span>
			<div class="min-w-0 flex-1">
				<p class="truncate text-xs text-stone-500">{label}</p>
				<p class="truncate text-xl font-semibold tracking-tight sm:text-2xl" title={full}>{value}</p>
				{#if subtext}<p class="truncate text-xs text-stone-500">{subtext}</p>{/if}
			</div>
		</div>
		<div class="mt-1.5 flex items-center gap-1.5 text-xs sm:mt-2">
			<Delta value={delta} {upGood} />
			<span class="truncate text-stone-400">{foot ?? 'vs ' + per.prevLabel.toLowerCase()}</span>
		</div>
		<div class="-mx-1 mt-auto pt-2"><Sparkline values={spark} height={34} {color} labels={sparkFmt ? sparkLabels : undefined} fmt={sparkFmt} prev={sparkPrev} prevLabel={per.prevLabel} /></div>
		{#if note}<p class="mt-2 text-[11px] leading-snug text-stone-400">{note}</p>{/if}
		{#if onclick}<span class="absolute top-3 right-3 inline-flex items-center gap-0.5 text-[11px] text-stone-400">{action} <ChevronRight class="size-3" /></span>{/if}
	</svelte:element>
	{/snippet}
{/snippet}

<!-- tombol Analisa / Permasalahan / Solusi di bawah kartu (terpisah dari klik kartu / tombol Detail) -->
{#snippet insightButtons(kind: InsightKind, notes: Note[], issues: Issue[])}
	<div class="grid grid-cols-3 divide-x divide-stone-100 border-t border-stone-100 dark:divide-stone-800 dark:border-stone-800">
		{#each SALES_TABS as t (t.k)}
			{@const n = t.k === 'analisa' ? notes.length : issues.length}
			<button
				type="button"
				onclick={() => openInsight(kind, t.k)}
				class="flex min-w-0 items-center justify-center gap-1 px-1.5 py-2 text-[11px] font-medium text-stone-600 transition hover:bg-stone-50 hover:text-stone-900 focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:outline-none focus-visible:ring-inset sm:text-xs dark:text-stone-300 dark:hover:bg-stone-800/40 dark:hover:text-stone-100"
			>
				{#if t.k === 'analisa'}<Sparkles class="size-3.5 shrink-0 text-brand-500" />{:else if t.k === 'masalah'}<TriangleAlert class="size-3.5 shrink-0 text-amber-500" />{:else}<Lightbulb class="size-3.5 shrink-0 text-emerald-500" />{/if}
				<span class="truncate">{t.l}</span>
				{#if n}<span class="shrink-0 rounded-full px-1 text-[10px] font-semibold tabular-nums {t.k === 'masalah' ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400' : t.k === 'solusi' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400' : 'bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300'}">{n}</span>{/if}
			</button>
		{/each}
	</div>
{/snippet}
{#snippet salesAnalysisButton()}{@render insightButtons('sales', analysis, problems)}{/snippet}

<!-- isi popup Analisa Total Penjualan: tab Analisa / Permasalahan / Solusi -->
{#snippet salesInsightsBody()}
	<div class="flex min-w-0 flex-col">
		<div>
			{#if salesTab === 'analisa'}
				<ul class="divide-y divide-stone-100 text-sm leading-snug dark:divide-stone-800">
					{#each iNotes as a (a.lead)}
						<li class="flex gap-2.5 py-2 first:pt-0 last:pb-0">
							<span class="mt-1.5 size-1.5 shrink-0 rounded-full {a.tone === 'up' ? 'bg-emerald-500' : a.tone === 'down' ? 'bg-rose-500' : 'bg-stone-300 dark:bg-stone-600'}" aria-hidden="true"></span>
							<p class="text-stone-600 dark:text-stone-300">
								<b class="font-medium {a.tone === 'up' ? 'text-emerald-700 dark:text-emerald-400' : a.tone === 'down' ? 'text-rose-700 dark:text-rose-400' : 'text-stone-900 dark:text-stone-100'}">{a.lead}</b>
								{a.text}
							</p>
						</li>
					{/each}
				</ul>
			{:else if !iIssues.length}
				<p class="flex items-center gap-2 py-2 text-sm text-emerald-700 dark:text-emerald-400">
					<CircleCheck class="size-4 shrink-0" />
					{salesTab === 'masalah' ? 'Tidak ditemukan masalah berarti pada periode ini.' : `Tidak ada yang perlu diperbaiki. Pertahankan kinerja ${insightKind === 'sales' ? 'penjualan' : 'stok'} saat ini.`}
				</p>
			{:else if salesTab === 'masalah'}
				<ul class="divide-y divide-stone-100 text-sm leading-snug dark:divide-stone-800">
					{#each iIssues as m (m.lead)}
						<li class="flex gap-2.5 py-2 first:pt-0 last:pb-0">
							<span class="mt-0.5 w-12 shrink-0 rounded px-1 text-center text-[10px] leading-4 font-semibold uppercase {m.level === 'high' ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400' : 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'}">{m.level === 'high' ? 'Tinggi' : 'Sedang'}</span>
							<p class="text-stone-600 dark:text-stone-300"><b class="font-medium text-stone-900 dark:text-stone-100">{m.lead}</b> {m.text}</p>
						</li>
					{/each}
				</ul>
			{:else}
				<ol class="divide-y divide-stone-100 text-sm leading-snug dark:divide-stone-800">
					{#each iIssues as m, i (m.lead)}
						<li class="flex gap-2.5 py-2.5 first:pt-0 last:pb-0">
							<span class="grid size-5 shrink-0 place-items-center rounded-full bg-emerald-100 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">{i + 1}</span>
							<div class="min-w-0">
								<p class="font-medium text-stone-900 dark:text-stone-100">{m.lead}</p>
								<ul class="mt-1 list-disc space-y-0.5 pl-4 text-stone-600 marker:text-stone-300 dark:text-stone-300 dark:marker:text-stone-600">
									{#each m.fix as f (f)}<li>{f}</li>{/each}
								</ul>
							</div>
						</li>
					{/each}
				</ol>
			{/if}
		</div>
	</div>
{/snippet}

<!-- satu baris daftar produk terlaris / tidak terlaris -->
{#snippet prodRow(r: ProdRow, i: number)}
	<!-- umur = hari sejak pertama diterima di toko s.d. hari ini (beda dengan r.life: s.d. jual terakhir) -->
	{@const age = r.terima && r.terima <= T ? days(r.terima, T) - 1 : null}
	<li class="flex items-center gap-3 rounded-xl px-1 py-1.5">
		<span class="grid size-7 shrink-0 place-items-center rounded-lg text-xs font-semibold tabular-nums {i === 0 ? (prodTab === 'top' ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900' : 'bg-rose-600 text-white dark:bg-rose-500') : 'bg-stone-100 text-stone-500 dark:bg-stone-800'}">{i + 1}</span>
		{#if canFoto}
			{#if hasFoto(r.model)}
				<button type="button" class="size-11 shrink-0 overflow-hidden rounded-lg border border-stone-200 bg-stone-100 transition hover:ring-2 hover:ring-brand-400 dark:border-stone-700 dark:bg-stone-800" onclick={() => openFoto(r.name, r.model)} aria-label="Lihat foto {r.name}">
					<img src="/api/produk-foto/{encodeURIComponent(r.model)}/utama" alt="" loading="lazy" decoding="async" class="size-full object-cover" />
				</button>
			{:else}
				<span class="grid size-11 shrink-0 place-items-center rounded-lg bg-stone-100 text-stone-300 dark:bg-stone-800 dark:text-stone-600" aria-hidden="true"><ImageOff class="size-4" /></span>
			{/if}
		{/if}
		<div class="min-w-0 flex-1">
			<div class="flex items-baseline justify-between gap-3">
				<span class="flex min-w-0 items-baseline gap-1.5">
					<span class="truncate text-sm font-medium">{r.name}</span>
					{#if age != null}<span class="shrink-0 rounded bg-stone-100 px-1 text-[10px] text-stone-500 tabular-nums dark:bg-stone-800 dark:text-stone-400" title="Umur: diterima pertama di toko {fdate(r.terima!)}">umur {num(age)} hr</span>{/if}
				</span>
				<span class="shrink-0 text-sm font-medium tabular-nums">
					{#if prodTab === 'bottom' && r.qty <= 0}<span class="text-rose-600 dark:text-rose-400">Tidak terjual</span>{:else}{prodSort === 'qty' ? num(r.qty) + ' pcs' : short(r.amount)}{/if}
				</span>
			</div>
			<!-- nama design & nama pendek dari master Model -->
			{#if r.design || r.short}
				<p class="truncate text-[11px] text-stone-500 dark:text-stone-400" title="Nama design: {r.design || '-'} · Nama pendek: {r.short || '-'}">
					{#if r.design === r.short}{r.design}{:else}{r.design || '-'} <span class="text-stone-300 dark:text-stone-600">·</span> {r.short || '-'}{/if}
				</p>
			{/if}
			<div class="mt-1 flex items-center gap-2">
				<span class="inline-flex w-24 shrink-0 items-center gap-1.5 truncate text-[11px] text-stone-400"><span class="size-2 rounded-[2px]" style="background:{catColor(r.cat)}"></span>{r.cat}</span>
				<div class="h-1.5 flex-1 rounded-full" style="background:var(--viz-grid)" title={prodTab === 'top' ? 'Penjualan' : 'Stok'}><div class="h-1.5 rounded-full" style="width:{r.bar}%;background:{prodTab === 'top' ? 'var(--viz-1)' : 'var(--viz-muted)'}"></div></div>
				<span class="shrink-0 text-right text-[11px] text-stone-400 tabular-nums">
					{#if prodTab === 'top'}{prodSort === 'qty' ? short(r.amount) : num(r.qty) + ' pcs'} · {/if}
					{#if r.stock == null}<span class="text-stone-300 dark:text-stone-600">stok …</span>
					{:else}<span class={r.stock <= 0 ? 'font-medium text-rose-600 dark:text-rose-400' : 'text-stone-500 dark:text-stone-400'}>stok {num(r.stock)}{r.stock <= 0 ? ' (habis)' : ''}</span>{/if}
					{#if r.life != null}
						· <span class="text-stone-500 dark:text-stone-400" title="Pertama diterima {fdate(r.terima!)} → jual terakhir {fdate(r.lastSale!)}">{num(r.life)} hr</span>
					{/if}
				</span>
			</div>
		</div>
	</li>
{/snippet}

<!-- kepala -->
<div class="mb-4 flex flex-wrap items-end justify-between gap-3">
	<div>
		<p class="text-sm text-stone-500">{new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
		<h1 class="text-2xl font-medium">{greet}, {auth.user?.name.split(' ')[0]} 👋</h1>
	</div>
	<div class="flex items-center gap-2">
		{#if showSales && data}<button class="btn btn-ghost btn-sm" onclick={() => load(true)} disabled={loading}><RotateCcw class="size-3.5 {loading ? 'animate-spin' : ''}" /> Refresh<span class="hidden text-stone-400 sm:inline">· {updatedAt}</span></button>{/if}
	</div>
</div>

{#if showStock && !showSales}
	<MasukJualStok year={new Date().getFullYear()} />
{/if}
{#if showDebt && !showSales}
	<RekapHutangCustomer />
{/if}

{#if showSales && !data}
	<div class="card mb-4 grid place-items-center px-4 py-16 text-center">
		{#if error}
			<p class="font-medium">{error}</p>
			<button class="btn btn-secondary mt-4" onclick={() => load(true)}><RotateCcw class="size-4" /> Coba lagi</button>
		{:else}
			<p class="text-sm text-stone-500">Memuat data penjualan…</p>
		{/if}
	</div>
{:else if showSales && data}
	<!-- filter: satu baris, mengatur semua angka penjualan di bawahnya -->
	<div class="card mb-4 flex flex-wrap items-center gap-2 p-2 sm:gap-3">
		<DateRangePicker bind:from bind:to min={MIN_DATE} maxDays={MAX_DAYS} />
		<div class="w-[calc(50%-0.25rem)] sm:w-48">
			<Select bind:value={channel} options={[{ value: '', label: 'Semua customer' }, ...customerOptions]} label="Customer" compact />
		</div>
		<div class="w-[calc(50%-0.25rem)] sm:w-44">
			<Select bind:value={category} options={[{ value: '', label: 'Semua kategori' }, ...categories]} label="Kategori" compact />
		</div>
		<div class="w-[calc(50%-0.25rem)] sm:w-44">
			<Select bind:value={payment} options={[{ value: '', label: 'Semua jenis bayar' }, ...payOptions(data.payments)]} label="Jenis bayar" compact />
		</div>
		{#if filtered}
			<button class="btn btn-ghost btn-sm" onclick={() => ((channel = ''), (category = ''), (payment = ''))}><RotateCcw class="size-3.5" /> Reset</button>
		{/if}
		<span class="ml-auto hidden text-xs text-stone-400 lg:inline">{periodText}</span>
	</div>

	<!-- KPI -->
	<div class="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-5">
		{@render kpi(BadgeDollarSign, 'var(--viz-1)', 'Total Penjualan', short(s.sales), money(s.sales), pctChange(s.sales, p.sales), series.map((x) => x.sales), undefined, true, () => (catOpen = true), `${num(s.qty)} pcs`, 'Detail', analysis.length ? salesAnalysisButton : undefined, short, prevSeries.map((x) => x.sales), `Penjualan kotor (qty × harga − diskon per baris) nota jual toko, online & marketplace EQUALTREV; retur tidak mengurangi. Persen & garis abu-abu = ${per.prevLabel.toLowerCase()}.`)}
		{#if showStock}
			<div class="card flex min-w-0 flex-col overflow-hidden">
			<div class="flex-1 p-3.5 sm:p-4">
				<div class="flex items-center justify-between gap-2">
					<p class="text-xs text-stone-500">Stok Toko per {fdate(per.to)}</p>
					{#if stockNow}
						<button type="button" class="btn btn-ghost btn-sm shrink-0" onclick={() => (stockCatOpen = true)}>
							Detail <ChevronRight class="size-3.5" />
						</button>
					{/if}
				</div>
				{#if stockNow}
					<div class="mt-2 grid grid-cols-2 gap-3">
						<div class="min-w-0">
							<p class="text-[11px] text-stone-400">Jumlah stok</p>
							<p class="truncate text-lg font-semibold tabular-nums">{num(stockNow.qty)} <span class="text-xs font-normal text-stone-500">pcs</span></p>
						</div>
						<div class="min-w-0">
							<p class="text-[11px] text-stone-400">Nilai persediaan <span class="text-stone-400/80">· harga beli</span></p>
							<p class="truncate text-lg font-semibold tabular-nums" title="{money(stockNow.nilai)} (qty × harga beli)">{short(stockNow.nilai)}</p>
						</div>
					</div>
				{:else}
					<div class="mt-2 rounded-xl bg-stone-50 px-3 py-2 text-xs text-stone-500 dark:bg-stone-800/50">
						Saldo stok belum tersedia untuk periode ini karena saldo awal bulan belum ada.
					</div>
				{/if}
				<p class="mt-2 text-[11px] leading-snug text-stone-400">Saldo awal bulan + terima − retur − jual + retur jual s.d. {fdate(per.to)}, semua toko EQUALTREV; nilai = qty × harga beli. Tidak ikut filter customer, kategori & jenis bayar.</p>
			</div>
			{#if stockAnalysis.length}{@render insightButtons('stock', stockAnalysis, stockProblems)}{/if}
			</div>
		{/if}
		{@render kpi(ReceiptText, 'var(--viz-3)', 'Jumlah Transaksi', num(s.trx), `${num(s.qty)} pcs terjual`, pctChange(s.trx, p.trx), series.map((x) => x.trx), undefined, true, undefined, undefined, 'Detail', undefined, (v) => `${num(v)} trx`, prevSeries.map((x) => x.trx), `Jumlah nota penjualan berbeda pada periode; satu nota dihitung sekali walau berisi banyak barang. Persen = vs ${per.prevLabel.toLowerCase()}.`)}
		{#if month}
			<div class="card flex min-w-0 flex-col p-3.5 sm:p-4">
				<div class="flex items-start gap-3">
					<span class="grid size-10 shrink-0 place-items-center rounded-xl" style="background:color-mix(in oklab, var(--viz-4) 15%, transparent);color:var(--viz-4)"><TrendingUp class="size-5" /></span>
					<div class="min-w-0 flex-1">
						<p class="truncate text-xs text-stone-500">Proyeksi Bulan Ini</p>
						<p class="truncate text-xl font-semibold tracking-tight sm:text-2xl" title={money(month.projected)}>{short(month.projected)}</p>
					</div>
				</div>
				<p class="mt-2 flex items-center gap-1.5 text-xs">
					<Delta value={month.pct == null ? null : month.pct - 100} />
					<span class="truncate text-stone-400">vs total bulan lalu</span>
				</p>
				<div class="mt-auto pt-3">
					<div class="mb-1.5 flex justify-between text-[11px] text-stone-500">
						<span>Berjalan <b class="font-semibold text-stone-800 dark:text-stone-200">{short(month.mtd)}</b></span>
						<span>Bulan lalu {short(month.last)}</span>
					</div>
					<div class="h-2 rounded-full" style="background:var(--seq-1)" role="meter" aria-valuenow={Math.round(month.progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Capaian berjalan terhadap bulan lalu">
						<div class="h-2 rounded-full transition-[width] duration-500" style="width:{month.progress}%;background:var(--viz-1)"></div>
					</div>
				</div>
				<p class="mt-2 text-[11px] leading-snug text-stone-400">Penjualan bulan ini s.d. hari ini ÷ jumlah hari berjalan × jumlah hari sebulan, dibanding total bulan lalu; bar = capaian berjalan terhadap bulan lalu. Tidak ikut pilihan periode, ikut filter customer, kategori & jenis bayar.</p>
			</div>
		{/if}
	</div>

	<!-- insight otomatis -->
	{#if insights.length}
		<div class="-mx-3 mb-4 flex snap-x gap-3 overflow-x-auto px-3 pb-1 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 sm:pb-0 2xl:grid-cols-4">
			{#each insights as ins, i (i)}
				<div class="card flex w-[78%] shrink-0 snap-start items-center gap-3 px-4 py-3 sm:w-auto">
					<span class="grid size-8 shrink-0 place-items-center rounded-lg {ins.tone === 'up' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400' : ins.tone === 'down' ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400' : 'bg-brand-100 text-brand-700 dark:bg-brand-500/15'}">
						{#if ins.tone === 'up'}<TrendingUp class="size-4" />{:else if ins.tone === 'down'}<TrendingDown class="size-4" />{:else}<Sparkles class="size-4" />{/if}
					</span>
					<p class="min-w-0 text-sm leading-snug"><span class="block truncate font-medium">{ins.lead}</span><span class="block truncate text-xs text-stone-500">{ins.text}</span><span class="mt-1 block text-[11px] leading-snug text-stone-400">{ins.note}</span></p>
				</div>
			{/each}
		</div>
	{/if}

	<!-- barang masuk, jual & stok per bulan (tahun periode terpilih), di atas rekap hutang -->
	{#if showStock}
		<MasukJualStok year={+per.to.slice(0, 4)} refresh={refreshN} />
	{/if}
	{#if showDebt}
		<RekapHutangCustomer />
	{/if}

	<div class="mb-4 grid gap-4 xl:grid-cols-12">
		<!-- tren -->
		<section class="card min-w-0 p-4 sm:p-5 xl:col-span-8">
			<div class="mb-3 flex flex-wrap items-start justify-between gap-3">
				<div>
					<h2 class="font-medium">{vsBeli ? 'Penjualan vs Pembelian' : `Tren ${METRICS.find((m) => m.key === metric)?.label}`}</h2>
					<div class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-500">
						<span class="inline-flex items-center gap-1.5"><span class="h-0.5 w-4 rounded-full" style="background:var(--viz-1)"></span>{vsBeli ? 'Penjualan' : periodText}</span>
						<span class="inline-flex items-center gap-1.5"><span class="h-0.5 w-4 rounded-full" style="background:{vsBeli ? 'var(--viz-2)' : 'var(--viz-muted)'}"></span>{vsBeli ? 'Pembelian (penerimaan barang)' : prevPeriodText}</span>
					</div>
				</div>
				<div class="flex flex-wrap items-center gap-2">
					{#if showStock}{@render seg([{ key: 'prev', label: 'vs Periode lalu' }, { key: 'beli', label: 'vs Pembelian' }], compare, (k) => (compare = k), 'Pembanding tren')}{/if}
					{#if !vsBeli}{@render seg(METRICS, metric, (k) => (metric = k), 'Ukuran tren')}{/if}
				</div>
			</div>
			<TrendChart
				points={trend}
				fmt={metricFmt}
				curLabel={vsBeli ? 'Penjualan' : 'Periode ini'}
				prevLabel={vsBeli ? 'Pembelian' : per.prevLabel}
				prevColor={vsBeli ? 'var(--viz-2)' : 'var(--viz-muted)'}
				delta={!vsBeli}
				ariaLabel="{vsBeli ? 'Penjualan vs pembelian' : `Tren ${METRICS.find((m) => m.key === metric)?.label}`} {periodText}"
			/>
			{#if vsBeli}
				<p class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-stone-100 pt-3 text-xs text-stone-500 dark:border-stone-800">
					{#if purchError}
						<span class="text-rose-600 dark:text-rose-400">{purchError}</span>
					{:else if !purchaseSeries}
						<span>Memuat data pembelian…</span>
					{:else}
						<span>Penjualan <b class="font-semibold text-stone-800 dark:text-stone-200" title={money(s.sales)}>{short(s.sales)}</b></span>
						<span>Pembelian <b class="font-semibold text-stone-800 dark:text-stone-200" title={money(purchaseTotal)}>{short(purchaseTotal)}</b></span>
						{#if purchaseTotal}<span>Penjualan {num(Math.round((s.sales / purchaseTotal) * 10) / 10)}× pembelian</span>{/if}
						{#if channel}<span class="text-stone-400">Pembelian tidak terpengaruh filter toko</span>{/if}
					{/if}
				</p>
			{/if}
			<p class="mt-3 text-[11px] leading-snug text-stone-400">
				{#if vsBeli}
					Tiap titik = {per.size === 1 ? 'satu hari' : 'satu minggu'}. Penjualan = penjualan kotor (ikut semua filter). Pembelian = penerimaan barang di gudang (TERIMA) menurut tanggal terima, nilai setelah diskon nota; retur ke supplier tidak dikurangkan; ikut filter kategori.
				{:else}
					Tiap titik = {per.size === 1 ? 'satu hari' : 'satu minggu'}; garis abu-abu = {prevPeriodText} ({per.prevLabel.toLowerCase()}) sebagai pembanding. {metric === 'trx' ? 'Transaksi = jumlah nota berbeda.' : 'Penjualan = qty × harga − diskon per baris; retur tidak mengurangi.'} Ikut semua filter.
				{/if}
			</p>
		</section>

		<!-- kategori -->
		<section class="card min-w-0 p-4 sm:p-5 xl:col-span-4">
			<div class="mb-4 flex items-start justify-between gap-3">
				<div>
					<h2 class="font-medium">Penjualan per Kategori</h2>
					<p class="text-xs text-stone-500">Klik untuk memfilter dashboard</p>
				</div>
				{@render seg([{ key: 'amount', label: 'Nilai' }, { key: 'qty', label: 'Qty' }], catMeasure, (k) => (catMeasure = k), 'Ukuran kategori')}
			</div>
			<Donut
				items={catSlices}
				fmt={catMeasure === 'qty' ? (v) => num(v) + ' pcs' : short}
				centerLabel={catMeasure === 'qty' ? 'Total qty' : 'Total penjualan'}
				selected={category}
				onselect={(k) => (category = category === k ? '' : k)}
			/>
			<p class="mt-3 text-[11px] leading-snug text-stone-400">Porsi {catMeasure === 'qty' ? 'qty' : 'nilai'} penjualan tiap kategori produk pada periode; ikut filter customer & jenis bayar. Filter kategori tidak menyembunyikan kategori lain supaya perbandingan tetap terlihat — kategori terpilih ditandai.</p>
		</section>
	</div>

	<div class="mb-4 grid gap-4 xl:grid-cols-12">
		<!-- kinerja channel -->
		<section class="card min-w-0 overflow-hidden xl:col-span-7">
			<div class="flex items-start justify-between gap-3 px-4 pt-4 pb-2 sm:px-5">
				<div>
					<h2 class="font-medium">Kinerja Customer</h2>
					<p class="text-xs text-stone-500">Klik baris untuk memfilter dashboard</p>
				</div>
				{#if chRows.length > TOP_CUSTOMERS}
					<button type="button" class="btn btn-ghost btn-sm shrink-0" onclick={() => (showAllCustomers = !showAllCustomers)}>
						{showAllCustomers ? `Tampilkan ${TOP_CUSTOMERS} teratas` : `Lihat semua customer (${num(chRows.length)})`}
					</button>
				{/if}
			</div>
			<div class="overflow-x-auto">
				<table class="tint-cols w-full text-sm">
					<thead>
						<tr class="text-left text-[11px] font-semibold tracking-wide text-stone-400 uppercase">
							<th class="py-2 pr-2 pl-4 font-semibold sm:pl-5">Customer</th>
							<th class="px-2 py-2 text-right font-semibold">Penjualan</th>
							<th class="hidden px-2 py-2 text-right font-semibold sm:table-cell">Trx</th>
							<th class="px-2 py-2 text-right font-semibold">Tumbuh</th>
							<th class="hidden py-2 pr-5 pl-2 font-semibold sm:table-cell">Kontribusi</th>
						</tr>
					</thead>
					<tbody>
						{#each visibleCustomerRows as r (r.id)}
							<tr
								class="cursor-pointer border-t border-stone-100 transition hover:bg-stone-50 dark:border-stone-800 dark:hover:bg-stone-800/40 {channel === r.id ? 'bg-stone-50 dark:bg-stone-800/60' : ''} {channel && channel !== r.id ? 'opacity-45' : ''}"
								onclick={() => (channel = channel === r.id ? '' : r.id)}
							>
								<td class="py-2.5 pr-2 pl-4 sm:pl-5">
									<button type="button" class="block max-w-44 text-left" aria-pressed={channel === r.id}>
										<span class="block truncate font-medium">{r.name}</span>
										<span class="block truncate text-xs text-stone-400">{r.city}</span>
									</button>
								</td>
								<td class="px-2 py-2.5 text-right font-medium tabular-nums" title={money(r.st.sales)}>{short(r.st.sales)}</td>
								<td class="hidden px-2 py-2.5 text-right tabular-nums sm:table-cell">{num(r.st.trx)}</td>
								<td class="px-2 py-2.5 text-right"><Delta value={r.growth} /></td>
								<td class="hidden py-2.5 pr-5 pl-2 sm:table-cell">
									<div class="flex items-center gap-2">
										<div class="h-1.5 min-w-16 flex-1 rounded-full" style="background:var(--viz-grid)">
											<div class="h-1.5 rounded-full" style="width:{r.share}%;background:var(--viz-1)"></div>
										</div>
										<span class="w-11 text-right text-xs tabular-nums text-stone-500">{num(Math.round(r.share * 10) / 10)}%</span>
									</div>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="border-t border-stone-100 px-4 py-3 text-[11px] leading-snug text-stone-400 sm:px-5 dark:border-stone-800">
				Penjualan & jumlah nota (Trx) tiap customer pada periode; ikut filter kategori & jenis bayar. Tumbuh = vs {per.prevLabel.toLowerCase()}. Kontribusi = porsi dari total penjualan semua customer. Nota tanpa kode customer masuk "Pelanggan Umum".
			</p>
		</section>

		<!-- pola harian -->
		<section class="card min-w-0 p-4 sm:p-5 xl:col-span-5">
			<div class="mb-3 flex items-start justify-between gap-3">
				<div>
					<h2 class="font-medium">Pola Penjualan Mingguan</h2>
					<p class="text-xs text-stone-500">Rata-rata penjualan per hari, per toko</p>
				</div>
				{#if chRows.length > TOP_CUSTOMERS}
					<button type="button" class="btn btn-ghost btn-sm shrink-0" onclick={() => (showAllWeeklyCustomers = !showAllWeeklyCustomers)}>
						{showAllWeeklyCustomers ? `Tampilkan ${TOP_CUSTOMERS} teratas` : `Lihat semua customer (${num(chRows.length)})`}
					</button>
				{/if}
			</div>
			<Heatmap rows={heat.rows} cols={DOW} values={heat.values} fmt={money} cellFmt={(v) => (v >= 1e6 ? (v / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + 'jt' : Math.round(v / 1e3) + 'rb')} />
			<p class="mt-3 text-[11px] leading-snug text-stone-400">
				Isi sel = total penjualan customer di hari itu ÷ banyaknya hari itu dalam periode (hari tanpa penjualan ikut dihitung); jt = juta, rb = ribu. Baris = {showAllWeeklyCustomers ? 'semua customer' : channel ? 'customer terpilih' : `${TOP_CUSTOMERS} customer dengan penjualan terbesar`}; ikut filter kategori & jenis bayar.
			</p>
		</section>
	</div>

	<div class="mb-4 grid gap-4 xl:grid-cols-12">
		<!-- produk terlaris / tidak terlaris: maks. 50, 10 per halaman -->
		<section class="card min-w-0 p-4 sm:p-5 xl:col-span-12">
			<div class="mb-3 flex flex-wrap items-start justify-between gap-3">
				<h2 class="font-medium">{prodTab === 'top' ? 'Produk Terlaris' : 'Produk Tidak Terlaris'}</h2>
				<div class="flex flex-wrap items-center gap-2">
					{@render seg([{ key: 'top', label: 'Terlaris' }, { key: 'bottom', label: 'Tidak Terlaris' }], prodTab, (k) => (prodTab = k), 'Jenis daftar produk')}
					{@render seg([{ key: 'amount', label: 'Nilai' }, { key: 'qty', label: 'Qty' }], prodSort, (k) => (prodSort = k), 'Urutkan produk')}
				</div>
			</div>
			<!-- tab kategori -->
			{#if prodKats.length > 1}
				<div class="scroll-tabs -mx-1 mb-3 flex gap-1 overflow-x-auto px-1" role="tablist" aria-label="Kategori produk">
					{#each ['', ...prodKats] as k (k)}
						<button
							type="button"
							role="tab"
							aria-selected={prodKat === k}
							class="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition {prodKat === k ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900' : 'bg-stone-100 text-stone-600 hover:text-stone-900 dark:bg-stone-800 dark:text-stone-300 dark:hover:text-stone-100'}"
							onclick={() => (prodKatSel = k)}
						>
							{#if k}<span class="size-2 rounded-[2px]" style="background:{catColor(k)}" aria-hidden="true"></span>{k}{:else}Semua{/if}
						</button>
					{/each}
				</div>
			{/if}
			<ol class="grid gap-x-10 gap-y-1 xl:grid-cols-2">
				{#each prodList.slice(prodStart, prodStart + PROD_PAGE) as r, i (r.name)}
					{@render prodRow(r, prodStart + i)}
				{:else}
					<li class="py-10 text-center text-sm text-stone-400">{prodTab === 'top' ? 'Belum ada penjualan pada filter ini' : produksiLoading ? 'Memuat stok…' : produksiError || 'Tidak ada model yang masih berstok'}</li>
				{/each}
			</ol>
			{#if prodList.length}
				<div class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-3 dark:border-stone-800">
					<p class="text-[11px] text-stone-400">
						<span class="font-medium text-stone-500 tabular-nums">{num(prodStart + 1)}–{num(Math.min(prodStart + PROD_PAGE, prodList.length))} dari {num(prodList.length)}</span> ·
						{prodKat ? `${prodKat} · ` : ''}{prodTab === 'top' ? `Urut penjualan terbesar · ${num(soldCount)} produk terjual` : `Model yang masih ada stoknya, urut penjualan terkecil · ${num(unsoldCount)} dari ${num(stockedCount)} model berstok tidak terjual`} · baris kecil di bawah nama = nama design · nama pendek (master Model) · nilai = qty × harga − diskon per baris · stok = stok toko per {fdate(per.to)}{prodTab === 'top' ? ' · ikut semua filter' : ' · umur = hari sejak pertama diterima di toko · ikut filter kategori'} · hr = dari pertama terima barang s.d. jual terakhir
					</p>
					<Pager page={prodCurPage} count={prodPages} onpage={(p) => (prodPage = p)} />
				</div>
			{/if}
		</section>

		<!-- persiapan produksi (di bawah produk terlaris) -->
		<PersiapanProduksi data={produksi} loading={produksiLoading} error={produksiError} from={per.from} to={per.to} prevLabel={per.prevLabel} {periodText} />
	</div>
{/if}

<div class="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
	<section class="card p-4 sm:p-5 lg:hidden">
		<h2 class="mb-3 font-medium">Modul</h2>
		<div class="grid grid-cols-3 gap-2">
			{#each modules as m (m.path)}
				<a href={m.path} class="flex flex-col items-center gap-1.5 rounded-xl p-3 text-center text-xs font-medium hover:bg-stone-50 dark:hover:bg-stone-800/50">
					<span class="grid size-11 place-items-center rounded-2xl bg-brand-50 text-brand-600 dark:bg-brand-500/10">{#if m.icon}<m.icon class="size-5" />{/if}</span>
					{m.label}
				</a>
			{/each}
		</div>
	</section>
</div>

{#if data}
	<Sheet bind:open={salesOpen} center size="lg" title={INSIGHT_TITLES[insightKind][salesTab]} subtitle={insightKind === 'sales' ? `${periodText} · vs ${per.prevLabel.toLowerCase()}${filtered ? ' · mengikuti filter' : ''}` : `Posisi ${fdate(per.to)} · penjualan ${periodText} · semua toko EQUALTREV`}>
		{@render salesInsightsBody()}
		{#snippet footer()}
			<div class="flex-1"></div>
			<button type="button" class="btn btn-secondary" onclick={() => (salesOpen = false)}>Tutup</button>
		{/snippet}
	</Sheet>
	<KategoriSheet bind:open={catOpen} {data} {per} {channel} {payment} channelName={channels.find((c) => c.id === channel)?.name ?? ''} {category} color={catColor} />
	{#if stock}<StokKategoriSheet bind:open={stockCatOpen} {stock} date={per.to} />{/if}
{/if}

<Sheet bind:open={fotoOpen} size="sm" title={fotoProduk?.name ?? 'Foto produk'} subtitle={fotoProduk?.model.model_id ?? ''}>
	{#if fotoProduk}
		{#key fotoProduk.model.id}
			<FotoPanel model={fotoProduk.model} canEdit={false} />
		{/key}
	{/if}
	{#snippet footer()}
		<div class="flex-1"></div>
		<button class="btn btn-secondary" onclick={() => (fotoOpen = false)}>Tutup</button>
	{/snippet}
</Sheet>
