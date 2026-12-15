/**
 * Perbandingan penjualan menjelang Idul Fitri (Toko): 120 hari (4 × 30 hari, LEBARAN_DAYS) sebelum hari raya tahun terpilih vs tahun lalu,
 * disejajarkan per "hari ke-n sebelum Lebaran" supaya bulan yang sama menjelang hari raya dibandingkan.
 * Aturan nota, toko & brand sama dengan Report Penjualan (nota JUAL, tanpa batal, toko EQUALTREV, brand dalam cakupan).
 */
import type { SessionUser } from '#lib/domain/types.ts';
import { LEBARAN_DAYS } from '#lib/domain/idul-fitri.ts';
import { AuthError } from './auth/users.ts';
import { request, sql } from './db.ts';
import { EQUAL_TOKO_IDS } from './equal.ts';
import { brandScope, brandWhere } from './master/service.ts';
import { REPORT_PENJUALAN_PATH } from './toko-report-penjualan.ts';
import { tokoReportParams } from './toko-report-supplier.ts';

export interface LebaranReport {
	year: number;
	/** tanggal Idul Fitri tahun terpilih & tahun lalu yang dipakai */
	lebaran: string;
	prevLebaran: string;
	/** hari ini (YYYY-MM-DD): hari sesudahnya di jendela tahun terpilih belum terjadi */
	asOf: string;
	/** [0 = tahun terpilih / 1 = tahun lalu, hari ke-n sebelum Lebaran (1–LEBARAN_DAYS), kategori, qty, nilai jual Rp] */
	rows: [0 | 1, number, string, number, number][];
}

const pad = (n: number) => String(n).padStart(2, '0');
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export async function tokoLebaran(user: SessionUser, year: unknown, selectedStore: unknown, lebaran: unknown, prevLebaran: unknown): Promise<LebaranReport> {
	const { y, store } = tokoReportParams(user, REPORT_PENJUALAN_PATH, 'Report Penjualan', year, selectedStore);
	if (!isDate(lebaran) || Number(lebaran.slice(0, 4)) !== y) throw new AuthError(`Tanggal Idul Fitri ${y} tidak valid`);
	if (!isDate(prevLebaran) || Number(prevLebaran.slice(0, 4)) !== y - 1) throw new AuthError(`Tanggal Idul Fitri ${y - 1} tidak valid`);

	const req = await request();
	req.input('lb', sql.Date, lebaran);
	req.input('lbp', sql.Date, prevLebaran);
	req.input('store', sql.VarChar(5), store);
	const brand = brandWhere(req, 'p.brand_id', false, brandScope(user));
	const result = await req.query(`
		SET NOCOUNT ON;
		DECLARE @f date = DATEADD(DAY, -${LEBARAN_DAYS}, @lb), @fp date = DATEADD(DAY, -${LEBARAN_DAYS}, @lbp);
		SELECT a.site_id, a.bukti,
		       CASE WHEN a.tgl >= @f THEN 0 ELSE 1 END AS yi,
		       CASE WHEN a.tgl >= @f THEN DATEDIFF(DAY, a.tgl, @lb) ELSE DATEDIFF(DAY, a.tgl, @lbp) END AS d
		INTO #n FROM dbo.T_TOKO1 a
		WHERE ((a.tgl >= @f AND a.tgl < @lb) OR (a.tgl >= @fp AND a.tgl < @lbp))
		  AND a.tipe_trans = 'JUAL'
		  AND UPPER(ISNULL(a.tipe_bayar, '')) <> 'BATAL'
		  AND (@store = '' OR RTRIM(a.toko_id) = @store)
		  AND a.toko_id IN ${EQUAL_TOKO_IDS};

		SELECT n.yi, n.d, RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-')) AS kat,
		       SUM(ISNULL(l.qty, 0)) AS qty,
		       SUM((ISNULL(l.qty, 0) * ISNULL(l.harga, 0)) - ISNULL(l.disc_rp, 0)) AS amt
		FROM #n n
		JOIN dbo.T_TOKO2 l ON l.site_id = n.site_id AND l.bukti = n.bukti
		JOIN dbo.M_PRODUK p ON p.produk_id = l.produk_id
		LEFT JOIN dbo.M_PRODUK_DEPT k ON k.grup_dept = p.grup_dept
		WHERE ${brand}
		GROUP BY n.yi, n.d, RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-'))
		HAVING SUM(ISNULL(l.qty, 0)) <> 0 OR SUM((ISNULL(l.qty, 0) * ISNULL(l.harga, 0)) - ISNULL(l.disc_rp, 0)) <> 0;
		DROP TABLE #n;`);

	const now = new Date();
	return {
		year: y,
		lebaran,
		prevLebaran,
		asOf: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
		rows: (result.recordset as Record<string, any>[]).map((r) => [Number(r.yi) as 0 | 1, Number(r.d), String(r.kat), Number(r.qty) || 0, Math.round(Number(r.amt) || 0)])
	};
}
