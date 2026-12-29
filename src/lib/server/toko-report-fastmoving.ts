/**
 * Laporan fast moving (Toko): qty & nilai penjualan per design (model) per 10 hari dalam setahun.
 * Periode = 3 per bulan (tgl 1–10, 11–20 & 21–akhir bulan), P0 = 1–10 Jan, P1 = 11–20 Jan, P2 = 21–31 Jan, …, P35 = 21–31 Des;
 * kartu Fast Moving menampilkan satu bulan terpilih.
 * Aturan nota, toko & brand sama dengan Report Penjualan (nota JUAL, tanpa batal, toko EQUALTREV, brand dalam cakupan).
 * Sell-through per design = qty terjual ÷ qty diterima toko (nota TERIMA), kumulatif s.d. akhir tahun terpilih (designs) atau
 * per 10 hari sejak tgl terima pertama design di toko (stWindows) → status Fast/Mid/Slow hari 1–10, 11–20, …, 51–60.
 */
import type { SessionUser } from '#lib/domain/types.ts';
import { request, sql } from './db.ts';
import { EQUAL_TOKO_IDS } from './equal.ts';
import { brandScope, brandWhere } from './master/service.ts';
import { REPORT_PENJUALAN_PATH } from './toko-report-penjualan.ts';
import { tokoReportParams } from './toko-report-supplier.ts';

/** jumlah periode 10 hari dalam setahun */
export const FAST_PERIODS = 36;
/** jumlah periode 10 hari sejak terima pertama (sesudahnya digabung ke indeks FAST_WINDOWS) */
export const FAST_WINDOWS = 6;

export interface FastMovingReport {
	year: number;
	/** tanggal hari ini bila tahun berjalan; null untuk tahun yang sudah lewat */
	asOf: string | null;
	/** tanggal hari ini (batas periode 10 hari yang masih berjalan) */
	today: string;
	/**
	 * designs[i] = [kode model, nama design, kategori, qty diterima toko s.d. akhir tahun, qty terjual s.d. akhir tahun, tgl terima pertama ('' = belum ada), departemen (M_PRODUK_DEPT2)];
	 * design yang terjual di tahun terpilih + design yang pertama kali diterima toko di tahun terpilih (walau belum terjual)
	 */
	designs: [string, string, string, number, number, string, string][];
	/** deret datar [indeks design, periode 0–35 (bulan − 1) × 3 + (0: tgl 1–10, 1: 11–20, 2: 21–akhir), qty, nilai jual Rp, …] (4 angka per baris) */
	facts: number[];
	/**
	 * deret datar [indeks design, w, qty diterima toko, qty terjual, …] (4 angka per baris); w = 10 hari ke-(w + 1) sejak tgl terima pertama
	 * (0 = hari 1–10, termasuk jual sebelum terima pertama; 1 = hari 11–20; …; 5 = hari 51–60; 6 = sesudahnya), s.d. hari ini
	 */
	stWindows: number[];
}

const pad = (n: number) => String(n).padStart(2, '0');

export async function tokoFastMoving(user: SessionUser, year: unknown, selectedStore: unknown): Promise<FastMovingReport> {
	const { y, store } = tokoReportParams(user, REPORT_PENJUALAN_PATH, 'Report Penjualan', year, selectedStore);
	const req = await request();
	req.input('from', sql.Date, `${y}-01-01`);
	req.input('to', sql.Date, `${y + 1}-01-01`);
	req.input('store', sql.VarChar(5), store);
	const brand = brandWhere(req, 'p.brand_id', false, brandScope(user));
	// nota TERIMA & JUAL s.d. akhir tahun disaring sekali ke #n, dipakai fakta jual & sell-through
	// (filter toko berupa subquery LIKE membuat join langsung ke T_TOKO1 lebih lambat)
	const result = await req.query(`
		SET NOCOUNT ON;
		SELECT a.site_id, a.bukti, a.tgl, a.tipe_trans, a.tipe_bayar INTO #n FROM dbo.T_TOKO1 a
		WHERE a.tgl < @to
		  AND a.tipe_trans IN ('TERIMA', 'TERIMA TOKO', 'JUAL', 'KIRIM MP')
		  AND (@store = '' OR RTRIM(a.toko_id) = @store)
		  AND a.toko_id IN ${EQUAL_TOKO_IDS};

		SELECT RTRIM(p.model_id) AS model_id,
		       (MONTH(a.tgl) - 1) * 3 + CASE WHEN DAY(a.tgl) > 20 THEN 2 WHEN DAY(a.tgl) > 10 THEN 1 ELSE 0 END AS per,
		       SUM(ISNULL(l.qty, 0)) AS qty,
		       SUM((ISNULL(l.qty, 0) * ISNULL(l.harga, 0)) - ISNULL(l.disc_rp, 0)) AS amt
		INTO #f
		FROM #n a
		JOIN dbo.T_TOKO2 l ON l.site_id = a.site_id AND l.bukti = a.bukti
		JOIN dbo.M_PRODUK p ON p.produk_id = l.produk_id
		WHERE a.tgl >= @from
		  AND a.tipe_trans IN ('JUAL', 'KIRIM MP')
		  AND UPPER(ISNULL(a.tipe_bayar, '')) <> 'BATAL'
		  AND ${brand}
		GROUP BY RTRIM(p.model_id), (MONTH(a.tgl) - 1) * 3 + CASE WHEN DAY(a.tgl) > 20 THEN 2 WHEN DAY(a.tgl) > 10 THEN 1 ELSE 0 END
		HAVING SUM(ISNULL(l.qty, 0)) <> 0;

		-- nota TERIMA & JUAL semua tahun (s.d. hari ini) untuk tgl terima pertama & sell-through per 10 hari sejak terima
		SELECT a.site_id, a.bukti, a.tgl, a.tipe_trans INTO #w FROM dbo.T_TOKO1 a
		WHERE a.tipe_trans IN ('TERIMA', 'TERIMA TOKO', 'JUAL', 'KIRIM MP')
		  AND UPPER(ISNULL(a.tipe_bayar, '')) <> 'BATAL'
		  AND (@store = '' OR RTRIM(a.toko_id) = @store)
		  AND a.toko_id IN ${EQUAL_TOKO_IDS};
		SELECT RTRIM(p.model_id) AS model_id, CAST(MIN(a.tgl) AS date) AS d0 INTO #d0
		FROM #w a
		JOIN dbo.T_TOKO2 l ON l.site_id = a.site_id AND l.bukti = a.bukti
		JOIN dbo.M_PRODUK p ON p.produk_id = l.produk_id
		WHERE a.tipe_trans IN ('TERIMA', 'TERIMA TOKO') AND ${brand}
		GROUP BY RTRIM(p.model_id);
		-- daftar design: terjual di tahun terpilih + pertama kali diterima toko di tahun terpilih (walau belum terjual)
		SELECT model_id INTO #m FROM #f UNION SELECT model_id FROM #d0 WHERE d0 >= @from AND d0 < @to;

		-- nama design & kategori sekali per model (nama sama dengan pivot Report Penjualan)
		SELECT u.model_id,
		       RTRIM(COALESCE(NULLIF(RTRIM(md.model_id_lama), ''), NULLIF(RTRIM(md.model_produk), ''), md.nama, u.model_id, '-')) AS design,
		       RTRIM(COALESCE(k.nama, NULLIF(RTRIM(md.grup_dept), ''), '-')) AS kat,
		       RTRIM(COALESCE(NULLIF(RTRIM(d2.nama), ''), NULLIF(RTRIM(md.dept_id), ''), '-')) AS sub
		FROM #m u
		LEFT JOIN dbo.M_PRODUK_MODEL md ON md.model_id = u.model_id
		LEFT JOIN dbo.M_PRODUK_DEPT k ON k.grup_dept = md.grup_dept
		LEFT JOIN dbo.M_PRODUK_DEPT2 d2 ON d2.grup_dept = md.grup_dept AND d2.dept_id = md.dept_id;

		SELECT model_id, per, qty, amt FROM #f;

		-- total diterima (TERIMA) & terjual (JUAL tanpa batal) s.d. akhir tahun terpilih per design, toko sama
		SELECT RTRIM(p.model_id) AS model_id,
		       SUM(CASE WHEN a.tipe_trans IN ('TERIMA', 'TERIMA TOKO') THEN ISNULL(l.qty, 0) ELSE 0 END) AS terima,
		       SUM(CASE WHEN a.tipe_trans IN ('JUAL', 'KIRIM MP') AND UPPER(ISNULL(a.tipe_bayar, '')) <> 'BATAL' THEN ISNULL(l.qty, 0) ELSE 0 END) AS jual
		FROM #n a
		JOIN dbo.T_TOKO2 l ON l.site_id = a.site_id AND l.bukti = a.bukti
		JOIN dbo.M_PRODUK p ON p.produk_id = l.produk_id
		WHERE p.model_id IN (SELECT model_id FROM #m)
		GROUP BY RTRIM(p.model_id);

		-- sell-through per 10 hari sejak tgl terima pertama per design (toko sama, s.d. hari ini, tidak dibatasi tahun):
		-- w = 0: hari ke-1–10 sejak terima pertama (tgl terima = hari 1, termasuk jual sebelum itu), 1: hari 11–20, …, 5: 51–60, 6: sesudahnya
		SELECT RTRIM(p.model_id) AS model_id, a.tgl, a.tipe_trans, l.qty INTO #wl
		FROM #w a
		JOIN dbo.T_TOKO2 l ON l.site_id = a.site_id AND l.bukti = a.bukti
		JOIN dbo.M_PRODUK p ON p.produk_id = l.produk_id
		WHERE p.model_id IN (SELECT model_id FROM #m);
		SELECT x.model_id, CONVERT(char(10), d.d0, 23) AS d0, x.w,
		       SUM(CASE WHEN x.tipe_trans IN ('TERIMA', 'TERIMA TOKO') THEN ISNULL(x.qty, 0) ELSE 0 END) AS terima,
		       SUM(CASE WHEN x.tipe_trans IN ('JUAL', 'KIRIM MP') THEN ISNULL(x.qty, 0) ELSE 0 END) AS jual
		FROM (
			SELECT w.*, CASE WHEN w.tgl < d.d0 THEN 0 WHEN DATEDIFF(DAY, d.d0, w.tgl) / 10 > ${FAST_WINDOWS} THEN ${FAST_WINDOWS} ELSE DATEDIFF(DAY, d.d0, w.tgl) / 10 END AS w
			FROM #wl w JOIN #d0 d ON d.model_id = w.model_id
		) x
		JOIN #d0 d ON d.model_id = x.model_id
		GROUP BY x.model_id, d.d0, x.w;
		DROP TABLE #f; DROP TABLE #n; DROP TABLE #w; DROP TABLE #wl; DROP TABLE #d0; DROP TABLE #m;`);
	const [designRows, factRows, totRows, weekRows] = result.recordsets as unknown as Record<string, unknown>[][];
	const text = (v: unknown) => String(v ?? '').trim() || '-';
	const tot = new Map(totRows.map((r) => [text(r.model_id), [Math.round(Number(r.terima) || 0), Math.round(Number(r.jual) || 0)]]));
	const firstIn = new Map(weekRows.map((r) => [text(r.model_id), String(r.d0 ?? '').trim()]));
	const designs: FastMovingReport['designs'] = [];
	const index = new Map<string, number>();
	for (const r of designRows) {
		const id = text(r.model_id);
		const [terima, jual] = tot.get(id) ?? [0, 0];
		index.set(id, designs.push([id, text(r.design), text(r.kat), terima, jual, firstIn.get(id) ?? '', text(r.sub)]) - 1);
	}
	const stWindows: number[] = [];
	for (const r of weekRows) {
		const di = index.get(text(r.model_id));
		if (di !== undefined) stWindows.push(di, Number(r.w) || 0, Math.round(Number(r.terima) || 0), Math.round(Number(r.jual) || 0));
	}
	const facts: number[] = [];
	for (const r of factRows) {
		const di = index.get(text(r.model_id));
		if (di === undefined) continue;
		facts.push(di, Number(r.per) || 0, Math.round(Number(r.qty) || 0), Math.round(Number(r.amt) || 0));
	}
	const now = new Date();
	const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
	return { year: y, asOf: y === now.getFullYear() ? today : null, today, designs, facts, stWindows };
}
