<script lang="ts" module>
	export type AnalisaScope = 'penjualan' | 'customer' | 'supplier';
</script>

<script lang="ts">
	/**
	 * Analisa otomatis (berbasis aturan, bukan model AI) untuk Report Penjualan, Report Customer & Report Supplier:
	 * merangkum data menu itu menjadi Analisa, Permasalahan, Solusi & Catatan. Ambang batas di konstanta LIMIT.
	 * Semua memakai data pivot (toko-report-penjualan.ts); Penjualan juga pembayaran, fast moving & perbandingan menjelang Idul Fitri,
	 * Customer juga jumlah customer.
	 */
	import { CircleCheck, Info, Lightbulb, TriangleAlert } from '@lucide/svelte';
	import { addDays, date as fdate, num, short } from '#lib/util/format.ts';
	import { IDUL_FITRI, LEBARAN_DAYS, LEBARAN_MONTH, LEBARAN_MONTHS } from '#lib/domain/idul-fitri.ts';
	import type { LebaranReport } from '#lib/server/toko-report-lebaran.ts';
	import type { PivotReport } from '#lib/server/toko-report-penjualan.ts';
	import type { PaymentReport } from '#lib/server/toko-report-pembayaran.ts';
	import type { FastMovingReport } from '#lib/server/toko-report-fastmoving.ts';
	import type { CustomerYearReport } from '#lib/server/toko-report-supplier.ts';

	let {
		scope,
		pivot,
		pay = null,
		fast = null,
		lebaran = null,
		jumlah = null,
		loading,
		location
	}: {
		scope: AnalisaScope;
		pivot: PivotReport | null;
		pay?: PaymentReport | null;
		fast?: FastMovingReport | null;
		/** 4 bulan menjelang Idul Fitri, tahun ini vs tahun lalu (Report Penjualan) */
		lebaran?: LebaranReport | null;
		/** jumlah customer per bulan (Report Customer) */
		jumlah?: CustomerYearReport | null;
		loading: boolean;
		location: string;
	} = $props();

	const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
	const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	const TITLE: Record<AnalisaScope, string> = { penjualan: 'Penjualan', customer: 'Customer', supplier: 'Supplier' };
	/** = FACT_SIZE di toko-report-penjualan.ts: [design, customer, bulan, qty, nilai jual, nilai terima] */
	const STRIDE = 6;
	/** ambang permasalahan (persen) */
	const LIMIT = {
		yoyDown: -5, // penjualan Rp vs tahun lalu
		katDown: -15, // kategori vs tahun lalu
		minShare: 3, // porsi minimal agar kategori/supplier ikut dinilai
		margin: 10, // margin laba kotor keseluruhan
		groupMargin: 8, // margin kategori / supplier
		priceDrop: -8, // harga rata-rata/pcs 3 bulan terakhir vs sebelumnya
		topCust: 20, // porsi 1 customer terbesar
		top5Cust: 60, // porsi 5 customer terbesar
		topSup: 40, // porsi 1 supplier terbesar
		noData: 10, // penjualan tanpa SPG / propinsi / supplier
		collect: 85, // uang diterima ÷ penjualan
		slow: 15, // design berstatus Slow
		monthDrop: -20, // bulan lengkap terakhir vs bulan sebelumnya
		trendDrop: -30, // supplier: 3 bulan terakhir vs 3 bulan sebelumnya
		dormant: 10, // porsi penjualan customer yang berhenti belanja 3 bulan terakhir
		activeDrop: -30, // customer aktif bulan lengkap terakhir vs rata-rata bulan sebelumnya
		lebaranDown: -10, // penjualan 4 bulan menjelang Idul Fitri vs tahun lalu
		lebaranKatDown: -20 // kategori menjelang Idul Fitri vs tahun lalu
	};

	type Point = { lead: string; text: string };
	type Problem = Point & { fix: string[] };
	type Ent = { qty: number; amt: number; cost: number; amtM: number[] };

	const pct = (a: number, b: number) => (b ? (a / b) * 100 : 0);
	const change = (cur: number, prev: number) => (prev ? ((cur - prev) / Math.abs(prev)) * 100 : null);
	const p1 = (v: number) => `${v.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;
	const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${p1(Math.abs(v))}`;
	const rp = (v: number) => `Rp ${short(v)}`;
	const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);
	const top = <K,>(m: Map<K, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]);
	const amtOf = <K,>(m: Map<K, Ent>) => new Map([...m].map(([k, v]) => [k, v.amt] as [K, number]));
	const newEnt = (): Ent => ({ qty: 0, amt: 0, cost: 0, amtM: Array(12).fill(0) });

	/** satu kali rangkum data pivot untuk semua analisa */
	function aggregate(pv: PivotReport) {
		const qtyM = Array(12).fill(0);
		const amtM = Array(12).fill(0);
		const costM = Array(12).fill(0);
		const kat = new Map<string, Ent>();
		const sup = new Map<string, Ent>();
		const supKat = new Map<string, Map<string, number>>();
		const cust = new Map<number, Ent>();
		const spg = new Map<string, number>();
		const prov = new Map<string, number>();
		const kota = new Map<string, number>();
		const add = <K,>(m: Map<K, Ent>, k: K, mi: number, q: number, a: number, c: number) => {
			const e = m.get(k) ?? newEnt();
			e.qty += q;
			e.amt += a;
			e.cost += c;
			e.amtM[mi] += a;
			m.set(k, e);
		};
		const { facts, designs } = pv;
		for (let i = 0; i < facts.length; i += STRIDE) {
			const m = facts[i + 2] - 1;
			const [q, a, c] = [facts[i + 3], facts[i + 4], facts[i + 5]];
			qtyM[m] += q;
			amtM[m] += a;
			costM[m] += c;
			const [k, , , s] = designs[facts[i]] ?? ['-', '-', '-', 'Tanpa supplier'];
			add(kat, k, m, q, a, c);
			add(sup, s, m, q, a, c);
			const sk = supKat.get(s) ?? new Map<string, number>();
			sk.set(k, (sk.get(k) ?? 0) + a);
			supKat.set(s, sk);
			const ci = facts[i + 1];
			add(cust, ci, m, q, a, c);
			const sp = pv.spgs?.[ci] ?? 'Tanpa sales';
			spg.set(sp, (spg.get(sp) ?? 0) + a);
			const pr = pv.provs?.[ci] ?? 'Tanpa propinsi';
			prov.set(pr, (prov.get(pr) ?? 0) + a);
			const ko = pv.kotas?.[ci] ?? 'Tanpa kota';
			kota.set(ko, (kota.get(ko) ?? 0) + a);
		}
		return { qtyM, amtM, costM, totalAmt: sum(amtM), totalQty: sum(qtyM), totalCost: sum(costM), kat, sup, supKat, cust, spg, prov, kota };
	}
	type Agg = ReturnType<typeof aggregate>;

	/** konteks waktu: tahun berjalan → bulan lengkap s.d. bulan lalu */
	function timing(pv: PivotReport) {
		const year = pv.year;
		const runMonth = pv.asOf ? Number(pv.asOf.slice(5, 7)) : 12;
		const runDay = pv.asOf ? Number(pv.asOf.slice(8, 10)) : 0;
		const full = pv.asOf ? runMonth - 1 : 12;
		const fullText = full === 12 ? 'setahun' : full >= 1 ? `Jan–${MON[full - 1]}` : '';
		const period = pv.asOf ? `Jan s.d. ${runDay} ${MON[runMonth - 1]} ${year}` : `tahun ${year}`;
		return { year, runMonth, runDay, full, fullText, period };
	}
	type Time = ReturnType<typeof timing>;
	const firstN = (arr: number[], n: number) => sum(arr.slice(0, n));

	type Out = { analisa: Point[]; masalah: Problem[]; catatan: string[] };

	/* ---------- analisa bersama ---------- */
	function concentration(out: Out, g: Agg, names: (ci: number) => string) {
		const custs = top(amtOf(g.cust));
		if (!custs.length) return;
		const c1 = pct(custs[0][1], g.totalAmt);
		const c5 = pct(sum(custs.slice(0, 5).map(([, a]) => a)), g.totalAmt);
		out.analisa.push({ lead: `${num(custs.length)} customer membeli`, text: `— terbesar ${names(custs[0][0])} (${p1(c1)}); 5 terbesar = ${p1(c5)} penjualan.` });
		if (c1 >= LIMIT.topCust || c5 >= LIMIT.top5Cust)
			out.masalah.push({
				lead: 'Penjualan bergantung pada sedikit customer',
				text: `— customer terbesar ${p1(c1)}, 5 terbesar ${p1(c5)}.`,
				fix: ['Perluas basis customer: program untuk customer menengah & kota/propinsi yang belum tergarap.', 'Jaga piutang customer besar (Rekap Hutang Customer) agar risiko tidak menumpuk di satu-dua customer.']
			});
	}
	function spgCheck(out: Out, g: Agg, withLead: boolean) {
		const named = top(g.spg).filter(([s]) => s !== 'Tanpa sales');
		if (withLead && named.length) out.analisa.push({ lead: `SPG/sales terbesar ${named[0][0]}`, text: `${p1(pct(named[0][1], g.totalAmt))} penjualan${named.length > 1 ? `; ${named.slice(1, 3).map(([s, a]) => `${s} ${p1(pct(a, g.totalAmt))}`).join(', ')}` : ''}.` });
		const noSpg = g.spg.get('Tanpa sales') ?? 0;
		if (pct(noSpg, g.totalAmt) >= LIMIT.noData)
			out.masalah.push({
				lead: `${p1(pct(noSpg, g.totalAmt))} penjualan tanpa SPG`,
				text: `(${rp(noSpg)}) — customer belum punya NIK sales.`,
				fix: ['Isi NIK SPG/sales di Master Customer agar kinerja SPG terukur & tanggung jawab penagihan jelas.']
			});
	}
	function wilayah(out: Out, g: Agg, withKota: boolean) {
		const named = top(g.prov).filter(([p]) => p !== 'Tanpa propinsi');
		if (named.length)
			out.analisa.push({
				lead: `Propinsi terbesar ${named[0][0]}`,
				text: `${p1(pct(named[0][1], g.totalAmt))} penjualan${named.length > 1 ? `; lalu ${named.slice(1, 3).map(([p, a]) => `${p} ${p1(pct(a, g.totalAmt))}`).join(', ')}` : ''}${withKota ? ` · ${num(named.length)} propinsi terjangkau` : ''}.`
			});
		if (withKota) {
			const kotas = top(g.kota).filter(([k]) => k !== 'Tanpa kota');
			if (kotas.length) out.analisa.push({ lead: `Kota terbesar ${kotas[0][0]}`, text: `${p1(pct(kotas[0][1], g.totalAmt))} penjualan dari ${num(kotas.length)} kota.` });
		}
		const noProv = g.prov.get('Tanpa propinsi') ?? 0;
		if (pct(noProv, g.totalAmt) >= LIMIT.noData)
			out.masalah.push({
				lead: `${p1(pct(noProv, g.totalAmt))} penjualan tanpa data propinsi`,
				text: `(${rp(noProv)}).`,
				fix: ['Lengkapi kota & propinsi (kolom wilayah) di Master Customer dan seragamkan penulisannya agar analisa wilayah akurat.']
			});
	}

	/* ---------- Report Penjualan ---------- */
	function penjualan(out: Out, pv: PivotReport, g: Agg, t: Time) {
		out.analisa.push({ lead: `Penjualan ${rp(g.totalAmt)}`, text: `(${num(g.totalQty)} pcs) ${t.period} di ${location}.` });

		// vs tahun lalu
		const prevM = Array(12).fill(0);
		const prevKat = new Map<string, number[]>();
		for (const [k, m, , a] of pv.prev.rows) {
			prevM[m - 1] += a;
			const arr = prevKat.get(k) ?? Array(12).fill(0);
			arr[m - 1] += a;
			prevKat.set(k, arr);
		}
		if (t.full >= 1 && sum(prevM)) {
			const yoy = change(firstN(g.amtM, t.full), firstN(prevM, t.full));
			if (yoy != null) {
				out.analisa.push({ lead: `${yoy >= 0 ? 'Tumbuh' : 'Turun'} ${p1(Math.abs(yoy))} vs ${t.year - 1}`, text: `— ${t.fullText}: ${rp(firstN(g.amtM, t.full))} vs ${rp(firstN(prevM, t.full))}.` });
				if (yoy <= LIMIT.yoyDown)
					out.masalah.push({
						lead: `Penjualan turun ${p1(Math.abs(yoy))} dibanding ${t.year - 1}`,
						text: `(${t.fullText}, nilai Rp).`,
						fix: ['Fokuskan perbaikan pada kategori yang turun paling dalam (lihat permasalahan kategori).', 'Cek ketersediaan stok model yang dulu laku & jadwalkan promo di bulan-bulan lemah.']
					});
			}
		}

		// bulan terbaik / terlemah, anjlok bulan terakhir
		if (t.full >= 2) {
			const idx = Array.from({ length: t.full }, (_, m) => m);
			const best = idx.reduce((b, m) => (g.amtM[m] > g.amtM[b] ? m : b), 0);
			const worst = idx.reduce((b, m) => (g.amtM[m] < g.amtM[b] ? m : b), 0);
			out.analisa.push({ lead: `Bulan terbaik ${MONTHS[best]}`, text: `(${rp(g.amtM[best])}); terlemah ${MONTHS[worst]} (${rp(g.amtM[worst])}).` });
			const last = t.full - 1;
			const mom = change(g.amtM[last], g.amtM[last - 1]);
			if (mom != null && mom <= LIMIT.monthDrop)
				out.masalah.push({
					lead: `${MONTHS[last]} turun ${p1(Math.abs(mom))} dari ${MONTHS[last - 1]}`,
					text: `(${rp(g.amtM[last])} vs ${rp(g.amtM[last - 1])}).`,
					fix: [`Bandingkan dengan ${MONTHS[last]} ${t.year - 1} untuk memastikan ini pola musiman atau bukan.`, 'Cek customer besar yang tidak belanja bulan itu & tindak lanjuti lewat SPG-nya.']
				});
		}

		// kategori
		const kats = top(amtOf(g.kat));
		if (kats.length) {
			const top3 = kats.slice(0, 3);
			out.analisa.push({ lead: `Kategori terbesar ${kats[0][0]}`, text: `${p1(pct(kats[0][1], g.totalAmt))} dari penjualan; 3 teratas (${top3.map(([k]) => k).join(', ')}) = ${p1(pct(sum(top3.map(([, a]) => a)), g.totalAmt))}.` });
		}
		if (t.full >= 1) {
			const prevTotal = firstN(prevM, t.full);
			const turun: { k: string; ch: number; cur: number; prev: number }[] = [];
			let fastest: { k: string; ch: number } | null = null;
			for (const [k, prevArr] of prevKat) {
				const prevA = firstN(prevArr, t.full);
				if (pct(prevA, prevTotal) < LIMIT.minShare) continue;
				const curA = firstN(g.kat.get(k)?.amtM ?? Array(12).fill(0), t.full);
				const ch = change(curA, prevA)!;
				if (ch <= LIMIT.katDown) turun.push({ k, ch, cur: curA, prev: prevA });
				if (!fastest || ch > fastest.ch) fastest = { k, ch };
			}
			if (fastest && fastest.ch > 0) out.analisa.push({ lead: `Kategori tumbuh tercepat ${fastest.k}`, text: `${signed(fastest.ch)} vs ${t.year - 1} (${t.fullText}).` });
			turun.sort((a, b) => a.ch - b.ch);
			if (turun.length)
				out.masalah.push({
					lead: `Kategori turun tajam vs ${t.year - 1}`,
					text: `— ${turun.slice(0, 3).map((x) => `${x.k} ${signed(x.ch)} (${rp(x.cur)} vs ${rp(x.prev)})`).join('; ')}.`,
					fix: [`Evaluasi model, harga & stok kategori ${turun.slice(0, 3).map((x) => x.k).join(', ')}; lihat pivot per Nama Design untuk design yang hilang/turun.`, 'Tambah varian dari design Fast di kategori tersebut (lihat Fast Moving) untuk produksi berikutnya.']
				});
		}

		margins(out, g, g.kat, 'kategori');

		// harga rata-rata / pcs
		if (g.totalQty > 0) {
			out.analisa.push({ lead: `Harga jual rata-rata ${rp(Math.round(g.totalAmt / g.totalQty))}/pcs`, text: `${t.period}.` });
			if (t.full >= 6) {
				const avg = (from: number, to: number) => {
					const q = sum(g.qtyM.slice(from, to));
					return q ? sum(g.amtM.slice(from, to)) / q : 0;
				};
				const recent = avg(t.full - 3, t.full);
				const before = avg(0, t.full - 3);
				const ch = change(recent, before);
				if (ch != null && ch <= LIMIT.priceDrop)
					out.masalah.push({
						lead: `Harga jual rata-rata turun ${p1(Math.abs(ch))}`,
						text: `— 3 bulan terakhir (${MON[t.full - 3]}–${MON[t.full - 1]}) ${rp(Math.round(recent))}/pcs vs sebelumnya ${rp(Math.round(before))}/pcs.`,
						fix: ['Cek apakah karena diskon/promo atau pergeseran ke kategori murah (lihat pivot Harga Jual Rata-rata per kategori).', 'Pastikan promo tidak menurunkan margin di bawah target.']
					});
			}
		}

		concentration(out, g, (ci) => pv.customers[ci] ?? '-');
		spgCheck(out, g, true);
		wilayah(out, g, false);

		// pembayaran
		if (pay) {
			const recv = sum(pay.rows.map((r) => r[3]));
			const lunas = sum(pay.rows.filter((r) => r[1] === 'P').map((r) => r[3]));
			const ratio = pct(recv, g.totalAmt);
			out.analisa.push({ lead: `Uang diterima ${rp(recv)}`, text: `= ${p1(ratio)} dari nilai penjualan; ${p1(pct(lunas, recv))} berupa pelunasan hutang.` });
			if (ratio < LIMIT.collect)
				out.masalah.push({
					lead: `Uang masuk baru ${p1(ratio)} dari penjualan`,
					text: `— selisih ${rp(g.totalAmt - recv)} menjadi piutang.`,
					fix: ['Tagih piutang yang jatuh tempo (Rekap Hutang Customer di Dashboard), mulai dari saldo terbesar.', 'Pertimbangkan batas kredit / DP untuk customer dengan sisa hutang tinggi.']
				});
		} else out.catatan.push('Data pembayaran belum termuat, analisa penagihan belum ikut.');

		// fast moving
		if (fast) {
			const st = { Fast: 0, Mid: 0, Slow: 0 };
			const qtyByDesign = new Map<number, number>();
			for (let i = 0; i < fast.facts.length; i += 4) qtyByDesign.set(fast.facts[i], (qtyByDesign.get(fast.facts[i]) ?? 0) + fast.facts[i + 2]);
			fast.designs.forEach(([, , , terima, jual], di) => {
				if (!terima || !(qtyByDesign.get(di) ?? 0)) return;
				const s = (jual / terima) * 100;
				if (s >= 80) st.Fast++;
				else if (s >= 60) st.Mid++;
				else st.Slow++;
			});
			const n = st.Fast + st.Mid + st.Slow;
			const best = top(qtyByDesign)[0];
			if (n) out.analisa.push({ lead: `${num(n)} design terjual`, text: `— Fast ${num(st.Fast)}, Mid ${num(st.Mid)}, Slow ${num(st.Slow)}${best ? `; terlaris ${fast.designs[best[0]]?.[1] ?? '-'} (${num(best[1])} pcs)` : ''}.` });
			if (n && pct(st.Slow, n) >= LIMIT.slow)
				out.masalah.push({
					lead: `${p1(pct(st.Slow, n))} design berstatus Slow`,
					text: `(${num(st.Slow)} design, sell-through < 60%).`,
					fix: ['Buat program cuci gudang / bundling untuk design Slow, atau retur ke gudang untuk dipindah ke toko lain.', 'Kurangi produksi ulang design dengan karakter serupa (bahan/warna/model) — cek di Analisa Persiapan Produksi.']
				});
			out.catatan.push('Status Fast/Mid/Slow memakai sell-through kumulatif sejak barang diterima, sehingga design lama cenderung Fast.');
		} else out.catatan.push('Data fast moving belum termuat, analisa design belum ikut.');

		if (lebaran) idulFitri(out, lebaran);
		else out.catatan.push('Data perbandingan menjelang Idul Fitri belum termuat (atau tanggal hari raya belum diisi), analisa Lebaran belum ikut.');
	}

	/** periode menjelang Idul Fitri tahun ini vs tahun lalu (dipilih di kartu, default LEBARAN_DAYS hari); bulan = 30 hari dihitung mundur dari akhir periode */
	function idulFitri(out: Out, lb: LebaranReport) {
		const y = lb.year;
		const span = Math.max(lb.days, lb.prevDays);
		const PER = Math.max(1, Math.ceil(span / LEBARAN_MONTH));
		const done = (d: number) => d <= lb.days && addDays(lb.lebaran, -d) <= lb.asOf;
		const bulan = (d: number) => PER - 1 - Math.floor((d - 1) / LEBARAN_MONTH); // 0 = bulan terjauh … PER − 1 = Bulan -1
		const label = (i: number) => `Bulan -${PER - i}`;
		const range = (i: number) => {
			const lo = LEBARAN_MONTH * (PER - 1 - i) + 1;
			return `H-${Math.min(span, lo + LEBARAN_MONTH - 1)} s.d. H-${lo}`;
		};
		const cur = { amt: Array(PER).fill(0), qty: Array(PER).fill(0) };
		const prev = { amt: Array(PER).fill(0), qty: Array(PER).fill(0) }; // hari yang sama dengan tahun ini
		const prevFull = Array(PER).fill(0);
		const katCur = new Map<string, number>();
		const katPrev = new Map<string, number>();
		let days = 0;
		for (let d = 1; d <= lb.days; d++) if (done(d)) days++;
		for (const [yi, d, k, qty, amt] of lb.rows) {
			const i = bulan(d);
			if (yi === 1) prevFull[i] += amt;
			if (!done(d)) continue;
			const t = yi === 0 ? cur : prev;
			t.amt[i] += amt;
			t.qty[i] += qty;
			const km = yi === 0 ? katCur : katPrev;
			km.set(k, (km.get(k) ?? 0) + amt);
		}
		const when = `${fdate(lb.from)} – ${fdate(lb.to)}`;
		if (!days) {
			out.catatan.push(`Periode menjelang Idul Fitri ${y} (${when}) belum dimulai, perbandingan Lebaran belum bisa dihitung.`);
			return;
		}
		const cA = sum(cur.amt), pA = sum(prev.amt);
		const ch = change(cA, pA);
		const partial = days < lb.days;
		if (ch != null)
			out.analisa.push({
				lead: `Menjelang Idul Fitri ${ch >= 0 ? 'naik' : 'turun'} ${p1(Math.abs(ch))} vs ${y - 1}`,
				text: `— periode ${when}${partial ? ` (${num(days)} hari pertama)` : ''}: ${rp(cA)} (${num(sum(cur.qty))} pcs) vs ${rp(pA)} (${num(sum(prev.qty))} pcs).`
			});
		else if (cA) out.analisa.push({ lead: `Penjualan menjelang Idul Fitri ${rp(cA)}`, text: `— tidak ada penjualan pada periode yang sama tahun ${y - 1}.` });

		// bulan puncak menjelang Lebaran, tahun ini & tahun lalu
		const peak = (a: number[]) => a.reduce((b, v, i) => (v > a[b] ? i : b), 0);
		if (!partial && cA) {
			const pc = peak(cur.amt), pp = peak(prevFull);
			out.analisa.push({
				lead: `Puncak menjelang Lebaran di ${label(pc)}`,
				text: `(${range(pc)}) = ${p1(pct(cur.amt[pc], cA))} dari seluruh periode${sum(prevFull) ? `; tahun ${y - 1} puncaknya ${pc === pp ? 'sama' : `di ${label(pp)}`}` : ''}.`
			});
		}

		// bulan yang turun paling dalam
		const monthCh = cur.amt.map((v, i) => ({ i, ch: change(v, prev.amt[i]) })).filter((x): x is { i: number; ch: number } => x.ch != null);
		const worst = monthCh.sort((a, b) => a.ch - b.ch)[0];
		const next = IDUL_FITRI[y + 1];
		const prepFix = next
			? `Idul Fitri ${y + 1} diperkirakan ${fdate(next)}: siapkan stok & produksi sebelum ${fdate(addDays(next, -LEBARAN_DAYS))} (awal Bulan -${LEBARAN_MONTHS}), terutama untuk ${label(peak(sum(prevFull) ? prevFull.map((v, i) => v + cur.amt[i]) : cur.amt))} yang biasanya paling ramai.`
			: `Siapkan stok & produksi Lebaran berikutnya paling lambat ${LEBARAN_MONTHS} bulan sebelum hari raya.`;
		if (ch != null && ch <= LIMIT.lebaranDown)
			out.masalah.push({
				lead: `Penjualan menjelang Idul Fitri turun ${p1(Math.abs(ch))} vs ${y - 1}`,
				text: `(${rp(cA)} vs ${rp(pA)})${worst && worst.ch < 0 ? `; terdalam di ${label(worst.i)} ${signed(worst.ch)}` : ''}.`,
				fix: [prepFix, 'Bandingkan stok & jumlah model baru menjelang Lebaran kedua tahun (kartu Perbandingan Menjelang Idul Fitri, Per Kategori) untuk melihat apakah turunnya karena barang kurang.']
			});

		// kategori yang turun menjelang Lebaran
		const katDown = [...katPrev]
			.filter(([, a]) => pct(a, pA) >= LIMIT.minShare)
			.map(([k, a]) => ({ k, prev: a, cur: katCur.get(k) ?? 0, ch: change(katCur.get(k) ?? 0, a)! }))
			.filter((x) => x.ch <= LIMIT.lebaranKatDown)
			.sort((a, b) => a.ch - b.ch);
		if (katDown.length)
			out.masalah.push({
				lead: 'Kategori turun menjelang Idul Fitri',
				text: `— ${katDown.slice(0, 3).map((x) => `${x.k} ${signed(x.ch)} (${rp(x.cur)} vs ${rp(x.prev)})`).join('; ')}.`,
				fix: [`Untuk Lebaran berikutnya, tambah stok & model baru kategori ${katDown.slice(0, 3).map((x) => x.k).join(', ')} lebih awal; cek design-nya di pivot per Nama Design.`, ...(ch != null && ch <= LIMIT.lebaranDown ? [] : [prepFix])]
			});
		else if (next && !(ch != null && ch <= LIMIT.lebaranDown))
			out.analisa.push({ lead: `Persiapan Idul Fitri ${y + 1}`, text: `— diperkirakan ${fdate(next)}; periode ${LEBARAN_MONTHS} bulan menjelang hari raya mulai ${fdate(addDays(next, -LEBARAN_DAYS))}.` });

		out.catatan.push(
			`Perbandingan Idul Fitri memakai periode ${when} (${num(lb.days)} hari) vs ${fdate(lb.prevFrom)} – ${fdate(lb.prevTo)} (${num(lb.prevDays)} hari), dibagi per ${LEBARAN_MONTH} hari dihitung mundur dari tanggal akhir periode${partial ? `; tahun ${y} baru ${num(days)} hari, dibanding hari yang sama tahun lalu` : ''}. Periode bisa diubah di kartu Perbandingan Menjelang Idul Fitri.`
		);
	}

	/** margin laba kotor keseluruhan & per kelompok (kategori / supplier) */
	function margins(out: Out, g: Agg, groups: Map<string, Ent>, noun: string) {
		if (!(g.totalCost > 0)) return;
		const laba = g.totalAmt - g.totalCost;
		const margin = pct(laba, g.totalAmt);
		const list = [...groups]
			.filter(([k, v]) => v.cost > 0 && pct(v.amt, g.totalAmt) >= 2 && k !== 'Tanpa supplier')
			.map(([k, v]) => ({ k, m: pct(v.amt - v.cost, v.amt), laba: v.amt - v.cost }))
			.sort((a, b) => b.m - a.m);
		out.analisa.push({
			lead: `Laba kotor ${rp(laba)}`,
			text: `margin ${p1(margin)}${list.length > 1 ? `; ${noun} margin tertinggi ${list[0].k} (${p1(list[0].m)}), terendah ${list.at(-1)!.k} (${p1(list.at(-1)!.m)})` : ''}.`
		});
		const low = list.filter((x) => x.m < LIMIT.groupMargin);
		if (margin < LIMIT.margin || low.length)
			out.masalah.push({
				lead: margin < LIMIT.margin ? `Margin laba kotor rendah (${p1(margin)})` : `Margin rendah di ${low.length} ${noun}`,
				text: low.length ? `— ${low.slice(-3).map((x) => `${x.k} ${p1(x.m)}${x.laba < 0 ? ' (rugi)' : ''}`).join('; ')}.` : `di bawah ${LIMIT.margin}%.`,
				fix:
					noun === 'supplier'
						? ['Negosiasi ulang harga terima dengan supplier bermargin tipis, atau naikkan harga jual produknya.', 'Kurangi porsi pembelian dari supplier tersebut bila margin tidak bisa diperbaiki.']
						: ['Tinjau selisih harga jual vs harga terima toko; naikkan harga jual atau negosiasi harga terima untuk kategori bermargin tipis.', 'Batasi diskon per baris di kategori tersebut; diskon besar langsung memotong laba.']
			});
	}

	/* ---------- Report Customer ---------- */
	function customer(out: Out, pv: PivotReport, g: Agg, t: Time) {
		const n = g.cust.size;
		out.analisa.push({ lead: `${num(n)} customer berbelanja`, text: `${t.period}, rata-rata ${rp(Math.round(g.totalAmt / Math.max(1, n)))} per customer (total ${rp(g.totalAmt)}).` });

		// customer aktif per bulan
		if (jumlah) {
			const months = jumlah.months.slice(0, t.runMonth);
			const active = months.filter((v) => v > 0);
			const avg = active.length ? sum(active) / active.length : 0;
			const peak = months.reduce((b, v, i) => (v > months[b] ? i : b), 0);
			out.analisa.push({ lead: `Rata-rata ${num(Math.round(avg))} customer aktif per bulan`, text: `— terbanyak ${MONTHS[peak]} (${num(months[peak])} customer).` });
			if (t.full >= 4) {
				const last = jumlah.months[t.full - 1];
				const before = sum(jumlah.months.slice(0, t.full - 1)) / (t.full - 1);
				const ch = change(last, before);
				if (ch != null && ch <= LIMIT.activeDrop)
					out.masalah.push({
						lead: `Customer aktif ${MONTHS[t.full - 1]} turun ${p1(Math.abs(ch))}`,
						text: `— ${num(last)} customer vs rata-rata ${num(Math.round(before))} di bulan sebelumnya.`,
						fix: ['Hubungi customer yang biasanya belanja tiap bulan lewat SPG-nya; cek apakah tertahan stok, harga, atau piutang.', 'Siapkan promo/model baru untuk menarik customer kembali di bulan berikutnya.']
					});
			}
		}

		// customer baru
		const isNew = (ci: number) => (pv.firstBuys?.[ci] ?? '').startsWith(`${t.year}-`);
		const baru = [...g.cust.keys()].filter(isNew);
		const baruAmt = sum(baru.map((ci) => g.cust.get(ci)!.amt));
		out.analisa.push({ lead: `${num(baru.length)} customer baru`, text: `(pertama kali belanja di ${t.year}), menyumbang ${p1(pct(baruAmt, g.totalAmt))} penjualan.` });
		if (t.full >= 3) {
			const recentNew = baru.filter((ci) => {
				const m = Number((pv.firstBuys?.[ci] ?? '').slice(5, 7));
				return m > t.full - 3 && m <= t.full;
			});
			if (!recentNew.length)
				out.masalah.push({
					lead: 'Tidak ada customer baru dalam 3 bulan terakhir',
					text: `(${MON[t.full - 3]}–${MON[t.full - 1]}).`,
					fix: ['Beri target akuisisi customer baru per SPG/sales.', 'Garap kota/propinsi yang belum terjangkau; tawarkan paket pembelian pertama (harga/DP khusus).']
				});
		}

		// customer berhenti belanja: beli sebelum 3 bulan terakhir, tidak beli di 3 bulan lengkap terakhir
		if (t.full >= 4) {
			const from = t.full - 3;
			const dorm = [...g.cust].filter(([, e]) => sum(e.amtM.slice(0, from)) > 0 && sum(e.amtM.slice(from, t.runMonth)) === 0).sort((a, b) => b[1].amt - a[1].amt);
			const dormAmt = sum(dorm.map(([, e]) => e.amt));
			if (dorm.length) out.analisa.push({ lead: `${num(dorm.length)} customer belum belanja lagi`, text: `sejak ${MONTHS[from]} (penjualan mereka sebelumnya ${rp(dormAmt)}).` });
			if (pct(dormAmt, g.totalAmt) >= LIMIT.dormant)
				out.masalah.push({
					lead: `${num(dorm.length)} customer berhenti belanja`,
					text: `— ${p1(pct(dormAmt, g.totalAmt))} penjualan tahun ini berasal dari mereka; terbesar: ${dorm.slice(0, 3).map(([ci, e]) => `${pv.customers[ci] ?? '-'} (${rp(e.amt)})`).join(', ')}.`,
					fix: ['Hubungi customer tersebut lewat SPG-nya; tanyakan kendala (stok, harga, model, pembayaran).', 'Cek sisa hutang mereka di Rekap Hutang Customer — bisa jadi belanja tertahan karena piutang.']
				});
		}

		concentration(out, g, (ci) => pv.customers[ci] ?? '-');
		wilayah(out, g, true);
		spgCheck(out, g, true);
	}

	/* ---------- Report Supplier ---------- */
	function supplier(out: Out, g: Agg, t: Time) {
		const sups = top(amtOf(g.sup));
		const named = sups.filter(([s]) => s !== 'Tanpa supplier');
		out.analisa.push({ lead: `${num(named.length)} supplier terjual`, text: `${t.period}: ${rp(g.totalAmt)} (${num(g.totalQty)} pcs).` });
		if (named.length) {
			const [s1, a1] = named[0];
			const e1 = g.sup.get(s1)!;
			const mainKat = top(g.supKat.get(s1) ?? new Map())[0];
			const top3 = named.slice(0, 3);
			out.analisa.push({
				lead: `Supplier terbesar ${s1}`,
				text: `${p1(pct(a1, g.totalAmt))} nilai & ${p1(pct(e1.qty, g.totalQty))} qty${mainKat ? `, terutama kategori ${mainKat[0]}` : ''}; 3 teratas = ${p1(pct(sum(top3.map(([, a]) => a)), g.totalAmt))}.`
			});
			if (pct(a1, g.totalAmt) >= LIMIT.topSup)
				out.masalah.push({
					lead: `Bergantung pada satu supplier (${s1})`,
					text: `— ${p1(pct(a1, g.totalAmt))} penjualan.`,
					fix: ['Kembangkan supplier alternatif untuk kategori utama agar pasokan tidak terganggu bila supplier ini bermasalah.', 'Sepakati jadwal & kapasitas produksi tertulis dengan supplier utama.']
				});
		}

		// tren 3 bulan terakhir vs 3 bulan sebelumnya
		if (t.full >= 6) {
			const r = (e: Ent) => sum(e.amtM.slice(t.full - 3, t.full));
			const b = (e: Ent) => sum(e.amtM.slice(t.full - 6, t.full - 3));
			const base = sum(g.amtM.slice(t.full - 6, t.full - 3));
			const trend = [...g.sup]
				.filter(([s, e]) => s !== 'Tanpa supplier' && pct(b(e), base) >= LIMIT.minShare)
				.map(([s, e]) => ({ s, ch: change(r(e), b(e))!, now: r(e), before: b(e) }))
				.sort((x, y) => y.ch - x.ch);
			if (trend.length) {
				const up = trend[0];
				if (up.ch > 0) out.analisa.push({ lead: `Supplier naik tercepat ${up.s}`, text: `${signed(up.ch)} (${MON[t.full - 3]}–${MON[t.full - 1]} vs 3 bulan sebelumnya).` });
				const down = trend.filter((x) => x.ch <= LIMIT.trendDrop);
				if (down.length)
					out.masalah.push({
						lead: 'Penjualan produk supplier turun tajam',
						text: `— ${down.slice(-3).map((x) => `${x.s} ${signed(x.ch)} (${rp(x.now)} vs ${rp(x.before)})`).join('; ')}; 3 bulan terakhir vs 3 bulan sebelumnya.`,
						fix: ['Cek apakah pasokan dari supplier tersebut terlambat/berkurang (stok kosong) atau modelnya kurang laku.', 'Bila modelnya kurang laku, minta supplier menyiapkan model baru mengikuti design Fast.']
					});
			}
		}

		margins(out, g, g.sup, 'supplier');

		const noSup = g.sup.get('Tanpa supplier')?.amt ?? 0;
		if (pct(noSup, g.totalAmt) >= LIMIT.noData)
			out.masalah.push({
				lead: `${p1(pct(noSup, g.totalAmt))} penjualan tanpa data supplier`,
				text: `(${rp(noSup)}).`,
				fix: ['Isi kode supplier di Master Produk / Model agar kinerja tiap supplier terukur lengkap.']
			});
	}

	const result = $derived.by<Out>(() => {
		const out: Out = { analisa: [], masalah: [], catatan: [] };
		if (!pivot) return out;
		const g = aggregate(pivot);
		const t = timing(pivot);
		if (!g.totalAmt) {
			out.analisa.push({ lead: 'Belum ada penjualan', text: `pada tahun ${t.year} untuk ${location}.` });
			return out;
		}
		if (scope === 'penjualan') penjualan(out, pivot, g, t);
		else if (scope === 'customer') customer(out, pivot, g, t);
		else supplier(out, g, t);

		if (pivot.asOf) out.catatan.unshift(`${MONTHS[t.runMonth - 1]} masih berjalan (s.d. tanggal ${t.runDay}); perbandingan antarbulan & dengan ${t.year - 1} memakai bulan lengkap ${t.fullText || '—'}.`);
		if (scope !== 'customer') out.catatan.push('Laba kotor memakai harga terima toko di baris penjualan; nota yang diinput lewat web menyimpan harga produksi, sehingga labanya bisa terhitung lebih besar.');
		if (scope === 'customer') out.catatan.push('Customer baru = pembelian pertamanya (sepanjang waktu) jatuh di tahun ini; customer bernama sama dengan SPG, kota & propinsi sama dihitung satu.');
		if (scope === 'supplier') out.catatan.push('Supplier diambil dari master produk / model; penjualan dihitung dari produk brand Equal di toko EQUALTREV.');
		out.catatan.push('Analisa ini dibuat otomatis dengan aturan & ambang tetap (bukan model AI); angka mengikuti tahun & toko yang dipilih.');
		return out;
	});
</script>

<section class="card overflow-clip">
	<div class="border-b border-stone-100 p-3 dark:border-stone-800">
		<h2 class="font-semibold">Analisa Otomatis {TITLE[scope]}</h2>
		<p class="text-xs text-stone-500">{location} · {pivot ? `Tahun ${pivot.year}` : '—'} · dari semua data di Report {TITLE[scope]}</p>
	</div>

	{#if loading && !pivot}
		<div class="p-8 text-center text-sm text-stone-500">Menyusun analisa…</div>
	{:else if pivot}
		<div class="grid gap-px bg-stone-100 lg:grid-cols-2 dark:bg-stone-800">
			<!-- analisa -->
			<div class="bg-white p-4 dark:bg-stone-900">
				<h3 class="mb-2 flex items-center gap-2 text-sm font-semibold"><Lightbulb class="size-4 text-brand-600" />Analisa</h3>
				<ul class="space-y-1.5 text-sm">
					{#each result.analisa as a, i (i)}
						<li class="leading-snug"><span class="font-medium">{a.lead}</span> <span class="text-stone-600 dark:text-stone-300">{a.text}</span></li>
					{/each}
				</ul>
			</div>

			<!-- permasalahan -->
			<div class="bg-white p-4 dark:bg-stone-900">
				<h3 class="mb-2 flex items-center gap-2 text-sm font-semibold"><TriangleAlert class="size-4 text-rose-600 dark:text-rose-400" />Permasalahan</h3>
				{#if result.masalah.length}
					<ol class="space-y-1.5 text-sm">
						{#each result.masalah as m, i (i)}
							<li class="flex gap-2 leading-snug">
								<span class="grid size-5 shrink-0 place-items-center rounded-full bg-rose-100 text-[11px] font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">{i + 1}</span>
								<span><span class="font-medium">{m.lead}</span> <span class="text-stone-600 dark:text-stone-300">{m.text}</span></span>
							</li>
						{/each}
					</ol>
				{:else}
					<p class="text-sm text-stone-500">Tidak ada permasalahan yang melewati ambang batas.</p>
				{/if}
			</div>

			<!-- solusi -->
			<div class="bg-white p-4 dark:bg-stone-900">
				<h3 class="mb-2 flex items-center gap-2 text-sm font-semibold"><CircleCheck class="size-4 text-emerald-600 dark:text-emerald-400" />Solusi</h3>
				{#if result.masalah.length}
					<ol class="space-y-2 text-sm">
						{#each result.masalah as m, i (i)}
							<li class="flex gap-2 leading-snug">
								<span class="grid size-5 shrink-0 place-items-center rounded-full bg-emerald-100 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">{i + 1}</span>
								<ul class="list-disc space-y-0.5 pl-4 text-stone-600 marker:text-stone-300 dark:text-stone-300">
									{#each m.fix as f, j (j)}<li>{f}</li>{/each}
								</ul>
							</li>
						{/each}
					</ol>
				{:else}
					<p class="text-sm text-stone-500">Pertahankan kondisi saat ini dan pantau angka bulan berikutnya.</p>
				{/if}
			</div>

			<!-- catatan -->
			<div class="bg-white p-4 dark:bg-stone-900">
				<h3 class="mb-2 flex items-center gap-2 text-sm font-semibold"><Info class="size-4 text-amber-600 dark:text-amber-400" />Catatan</h3>
				<ul class="list-disc space-y-1 pl-4 text-sm text-stone-600 marker:text-stone-300 dark:text-stone-300">
					{#each result.catatan as c, i (i)}<li class="leading-snug">{c}</li>{/each}
				</ul>
			</div>
		</div>
	{/if}
</section>
