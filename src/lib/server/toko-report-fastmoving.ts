/**
 * Laporan fast moving (Toko): qty & nilai penjualan per design (model) per setengah bulan dalam setahun.
 * Periode = setengah bulan: 2 per bulan (tgl 1–15 & 16–akhir bulan), P0 = 1–15 Jan, P1 = 16–31 Jan, …, P23 = 16–31 Des;
 * kartu Fast Moving menampilkan satu bulan terpilih.
 * Aturan nota, toko & brand sama dengan Report Penjualan (nota JUAL, tanpa batal, toko EQUALTREV, brand dalam cakupan).
 * Sell-through per design = qty terjual ÷ qty diterima toko (nota TERIMA), kumulatif s.d. akhir tahun terpilih (designs) atau
 * s.d. akhir bulan terpilih (dari stMonths).
 */
import type { SessionUser } from '#lib/domain/types.ts';
import { request, sql } from './db.ts';
import { EQUAL_TOKO_IDS } from './equal.ts';
import { brandScope, brandWhere } from './master/service.ts';
import { REPORT_PENJUALAN_PATH } from './toko-report-penjualan.ts';
import { tokoReportParams } from './toko-report-supplier.ts';

/** jumlah periode setengah bulan dalam setahun */
export const FAST_PERIODS = 24;

export interface FastMovingReport {
	year: number;
	/** tanggal hari ini bila tahun berjalan; null untuk tahun yang sudah lewat */
	asOf: string | null;
	/** designs[i] = [kode model, nama design, kategori, qty diterima toko s.d. akhir tahun, qty terjual s.d. akhir tahun] */
	designs: [string, string, string, number, number][];
	/** deret datar [indeks design, periode 0–23 (bulan − 1) × 2 + (tgl > 15), qty, nilai jual Rp, …] (4 angka per baris) */
	facts: number[];
	/** deret datar [indeks design, bulan (0 = sebelum tahun terpilih, 1–12), qty diterima toko, qty terjual, …] (4 angka per baris) */
	stMonths: number[];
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
		  AND a.tipe_trans IN ('TERIMA', 'JUAL')
		  AND (@store = '' OR RTRIM(a.toko_id) = @store)
		  AND a.toko_id IN ${EQUAL_TOKO_IDS};

		SELECT RTRIM(p.model_id) AS model_id,
		       (MONTH(a.tgl) - 1) * 2 + CASE WHEN DAY(a.tgl) > 15 THEN 1 ELSE 0 END AS per,
		       SUM(ISNULL(l.qty, 0)) AS qty,
		       SUM((ISNULL(l.qty, 0) * ISNULL(l.harga, 0)) - ISNULL(l.disc_rp, 0)) AS amt
		INTO #f
		FROM #n a
		JOIN dbo.T_TOKO2 l ON l.site_id = a.site_id AND l.bukti = a.bukti
		JOIN dbo.M_PRODUK p ON p.produk_id = l.produk_id
		WHERE a.tgl >= @from
		  AND a.tipe_trans = 'JUAL'
		  AND UPPER(ISNULL(a.tipe_bayar, '')) <> 'BATAL'
		  AND ${brand}
		GROUP BY RTRIM(p.model_id), (MONTH(a.tgl) - 1) * 2 + CASE WHEN DAY(a.tgl) > 15 THEN 1 ELSE 0 END
		HAVING SUM(ISNULL(l.qty, 0)) <> 0;

		-- nama design & kategori sekali per model (nama sama dengan pivot Report Penjualan)
		SELECT u.model_id,
		       RTRIM(COALESCE(NULLIF(RTRIM(md.model_id_lama), ''), NULLIF(RTRIM(md.model_produk), ''), md.nama, u.model_id, '-')) AS design,
		       RTRIM(COALESCE(k.nama, NULLIF(RTRIM(md.grup_dept), ''), '-')) AS kat
		FROM (SELECT DISTINCT model_id FROM #f) u
		LEFT JOIN dbo.M_PRODUK_MODEL md ON md.model_id = u.model_id
		LEFT JOIN dbo.M_PRODUK_DEPT k ON k.grup_dept = md.grup_dept;

		SELECT model_id, per, qty, amt FROM #f;

		-- sell-through: diterima (TERIMA) & terjual (JUAL tanpa batal) per bulan (0 = sebelum tahun terpilih), toko sama
		SELECT RTRIM(p.model_id) AS model_id, CASE WHEN a.tgl < @from THEN 0 ELSE MONTH(a.tgl) END AS m,
		       SUM(CASE WHEN a.tipe_trans = 'TERIMA' THEN ISNULL(l.qty, 0) ELSE 0 END) AS terima,
		       SUM(CASE WHEN a.tipe_trans = 'JUAL' AND UPPER(ISNULL(a.tipe_bayar, '')) <> 'BATAL' THEN ISNULL(l.qty, 0) ELSE 0 END) AS jual
		FROM #n a
		JOIN dbo.T_TOKO2 l ON l.site_id = a.site_id AND l.bukti = a.bukti
		JOIN dbo.M_PRODUK p ON p.produk_id = l.produk_id
		WHERE p.model_id IN (SELECT model_id FROM #f)
		GROUP BY RTRIM(p.model_id), CASE WHEN a.tgl < @from THEN 0 ELSE MONTH(a.tgl) END;
		DROP TABLE #f; DROP TABLE #n;`);
	const [designRows, factRows, stRows] = result.recordsets as unknown as [Record<string, unknown>[], Record<string, unknown>[], Record<string, unknown>[]];
	const text = (v: unknown) => String(v ?? '').trim() || '-';
	// total s.d. akhir tahun per model (untuk designs) dari rincian per bulan
	const st = new Map<string, [number, number]>();
	for (const r of stRows) {
		const t = st.get(text(r.model_id)) ?? [0, 0];
		t[0] += Math.round(Number(r.terima) || 0);
		t[1] += Math.round(Number(r.jual) || 0);
		st.set(text(r.model_id), t);
	}
	const designs: FastMovingReport['designs'] = [];
	const index = new Map<string, number>();
	for (const r of designRows) {
		const id = text(r.model_id);
		const [terima, jual] = st.get(id) ?? [0, 0];
		index.set(id, designs.push([id, text(r.design), text(r.kat), terima, jual]) - 1);
	}
	const stMonths: number[] = [];
	for (const r of stRows) {
		const di = index.get(text(r.model_id));
		if (di !== undefined) stMonths.push(di, Number(r.m) || 0, Math.round(Number(r.terima) || 0), Math.round(Number(r.jual) || 0));
	}
	const facts: number[] = [];
	for (const r of factRows) {
		const di = index.get(text(r.model_id));
		if (di === undefined) continue;
		facts.push(di, Number(r.per) || 0, Math.round(Number(r.qty) || 0), Math.round(Number(r.amt) || 0));
	}
	const now = new Date();
	return { year: y, asOf: y === now.getFullYear() ? `${y}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` : null, designs, facts, stMonths };
}
