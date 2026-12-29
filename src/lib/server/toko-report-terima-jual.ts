/**
 * Perbandingan penerimaan barang & penjualan dua periode 5 bulan, bulan awal bebas dipilih (Report Penjualan), per kategori per bulan.
 * Penerimaan = nota TERIMA toko, nilai = qty × harga beli (M_PRODUK.hjual, sama dengan Mutasi Stok); penjualan sama dengan
 * Report Penjualan (nota JUAL + KIRIM MP tanpa batal, nilai = qty × harga − diskon per baris). Toko EQUALTREV, brand dalam cakupan.
 */
import type { SessionUser } from '#lib/domain/types.ts';
import { AuthError } from './auth/users.ts';
import { request, sql } from './db.ts';
import { EQUAL_TOKO_IDS } from './equal.ts';
import { brandScope, brandWhere } from './master/service.ts';
import { REPORT_PENJUALAN_PATH } from './toko-report-penjualan.ts';
import { tokoReportParams } from './toko-report-supplier.ts';

/** panjang tiap periode (bulan) */
export const PERIODE_BULAN = 5;

export interface TerimaJualPeriode {
	/** bulan awal tiap periode (YYYY-MM); periode = PERIODE_BULAN bulan mulai bulan itu */
	from1: string;
	from2: string;
	/** hari ini (YYYY-MM-DD) */
	asOf: string;
	/**
	 * [periode 1 / 2, kategori, bulan ke-n (0–4), 1 = tidak ikut ± % (tanggal itu belum terjadi di salah satu periode), terima qty, terima Rp, jual qty, jual Rp]
	 */
	rows: [1 | 2, string, number, 0 | 1, number, number, number, number][];
}

const pad = (n: number) => String(n).padStart(2, '0');
/** bulan YYYY-MM digeser n bulan */
const addMonth = (ym: string, n: number) => {
	const t = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + n;
	return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
};
function bulan(v: unknown): string {
	if (typeof v !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) throw new AuthError('Bulan awal periode tidak valid');
	return v;
}

export async function tokoTerimaJualPeriode(user: SessionUser, start1: unknown, start2: unknown, selectedStore: unknown): Promise<TerimaJualPeriode> {
	const [p1, p2] = [bulan(start1), bulan(start2)];
	const { store } = tokoReportParams(user, REPORT_PENJUALAN_PATH, 'Report Penjualan', p1.slice(0, 4), selectedStore);
	tokoReportParams(user, REPORT_PENJUALAN_PATH, 'Report Penjualan', p2.slice(0, 4), selectedStore);
	const now = new Date();
	const thisMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
	/** tanggal terakhir yang dibandingkan di bulan ke-i: 0 = belum berjalan di salah satu periode, 31 = sebulan penuh di keduanya */
	const cut = Array.from({ length: PERIODE_BULAN }, (_, i) => {
		const last = [addMonth(p1, i), addMonth(p2, i)].sort()[1];
		return last > thisMonth ? 0 : last === thisMonth ? now.getDate() : 31;
	});
	const req = await request();
	req.input('f1', sql.Date, `${p1}-01`);
	req.input('t1', sql.Date, `${addMonth(p1, PERIODE_BULAN)}-01`);
	req.input('f2', sql.Date, `${p2}-01`);
	req.input('t2', sql.Date, `${addMonth(p2, PERIODE_BULAN)}-01`);
	req.input('store', sql.VarChar(5), store);
	const brand = brandWhere(req, 'p.brand_id', false, brandScope(user));
	const nota = `a.tipe_trans IN ('TERIMA', 'TERIMA TOKO', 'JUAL', 'KIRIM MP')
		  AND UPPER(ISNULL(a.tipe_bayar, '')) <> 'BATAL'
		  AND (@store = '' OR RTRIM(a.toko_id) = @store)
		  AND a.toko_id IN ${EQUAL_TOKO_IDS}`;
	const masuk = `CASE WHEN a.tipe_trans IN ('TERIMA', 'TERIMA TOKO') THEN 1 ELSE 0 END`;
	// nota disaring dulu ke #n (filter toko berupa subquery LIKE membuat join langsung lebih lambat); dua periode boleh tumpang tindih
	const result = await req.query(`
		SET NOCOUNT ON;
		SELECT a.site_id, a.bukti, 1 AS per, DATEDIFF(MONTH, @f1, a.tgl) AS i, DAY(a.tgl) AS d, ${masuk} AS masuk
		INTO #n FROM dbo.T_TOKO1 a WHERE a.tgl >= @f1 AND a.tgl < @t1 AND ${nota};
		INSERT INTO #n
		SELECT a.site_id, a.bukti, 2, DATEDIFF(MONTH, @f2, a.tgl), DAY(a.tgl), ${masuk}
		FROM dbo.T_TOKO1 a WHERE a.tgl >= @f2 AND a.tgl < @t2 AND ${nota};

		SELECT x.per, x.i, x.late, x.kat, SUM(x.tq) AS tq, SUM(x.tn) AS tn, SUM(x.jq) AS jq, SUM(x.jn) AS jn
		FROM (
			SELECT n.per, n.i, CASE WHEN n.d > CASE n.i ${cut.map((c, i) => `WHEN ${i} THEN ${c}`).join(' ')} END THEN 1 ELSE 0 END AS late,
			       RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-')) AS kat,
			       CASE WHEN n.masuk = 1 THEN ISNULL(l.qty, 0) ELSE 0 END AS tq,
			       CASE WHEN n.masuk = 1 THEN ISNULL(l.qty, 0) * ISNULL(p.hjual, 0) ELSE 0 END AS tn,
			       CASE WHEN n.masuk = 0 THEN ISNULL(l.qty, 0) ELSE 0 END AS jq,
			       CASE WHEN n.masuk = 0 THEN (ISNULL(l.qty, 0) * ISNULL(l.harga, 0)) - ISNULL(l.disc_rp, 0) ELSE 0 END AS jn
			FROM #n n
			JOIN dbo.T_TOKO2 l ON l.site_id = n.site_id AND l.bukti = n.bukti
			JOIN dbo.M_PRODUK p ON p.produk_id = l.produk_id
			LEFT JOIN dbo.M_PRODUK_DEPT k ON k.grup_dept = p.grup_dept
			WHERE ${brand}
		) x
		GROUP BY x.per, x.i, x.late, x.kat;
		DROP TABLE #n;`);
	return {
		from1: p1,
		from2: p2,
		asOf: `${thisMonth}-${pad(now.getDate())}`,
		rows: (result.recordset as Record<string, any>[]).map((r) => [
			Number(r.per) as 1 | 2,
			String(r.kat ?? '').trim() || '-',
			Number(r.i),
			Number(r.late) as 0 | 1,
			+r.tq || 0,
			Math.round(+r.tn || 0),
			+r.jq || 0,
			Math.round(+r.jn || 0)
		])
	};
}
