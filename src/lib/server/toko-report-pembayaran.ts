/**
 * Laporan pembayaran customer (Toko), per hari dalam setahun — halaman merangkumnya per minggu / per bulan.
 * Uang masuk dari nota JUAL toko EQUALTREV (selain BOOKING / BATAL):
 * - bayar saat nota (langsung / DP) pada tanggal nota = T_TOKO1.payment − pelunasan di T_PAYMENT
 *   (T_TOKO1.payment = total sudah dibayar, termasuk pelunasan)
 * - pelunasan hutang pada tanggal bayarnya = baris T_PAYMENT (selain BATAL)
 */
import type { SessionUser } from '#lib/domain/types.ts';
import { request, sql } from './db.ts';
import { EQUAL_TOKO_IDS } from './equal.ts';
import { brandScope, brandWhere } from './master/service.ts';
import { REPORT_PENJUALAN_PATH } from './toko-report-penjualan.ts';
import { tokoReportParams } from './toko-report-supplier.ts';

/** N = bayar saat nota, P = pelunasan hutang */
export type PaymentSource = 'N' | 'P';

export interface PaymentReport {
	year: number;
	/** tanggal hari ini bila tahun berjalan; null untuk tahun yang sudah lewat */
	asOf: string | null;
	/** [tanggal YYYY-MM-DD, sumber, cara bayar (CASH / TRANSFER / DEBIT / UTANG = DP nota utang / ''), nilai Rp, jumlah transaksi] */
	rows: [string, PaymentSource, string, number, number][];
}

const pad = (n: number) => String(n).padStart(2, '0');

export async function tokoPembayaran(user: SessionUser, year: unknown, selectedStore: unknown): Promise<PaymentReport> {
	const { y, store } = tokoReportParams(user, REPORT_PENJUALAN_PATH, 'Report Penjualan', year, selectedStore);
	const req = await request();
	req.input('from', sql.Date, `${y}-01-01`);
	req.input('to', sql.Date, `${y + 1}-01-01`);
	req.input('store', sql.VarChar(5), store);
	// sama dengan Rekap Hutang Customer: brand nota boleh kosong
	const brand = brandWhere(req, 'a.brand_id', true, brandScope(user));
	const nota = `a.tipe_trans = 'JUAL'
		  AND NULLIF(LTRIM(RTRIM(a.tipe_bayar)), '') IS NOT NULL
		  AND a.tipe_bayar NOT IN ('BOOKING', 'BATAL')
		  AND (@store = '' OR RTRIM(a.toko_id) = @store)
		  AND a.toko_id IN ${EQUAL_TOKO_IDS}
		  AND ${brand}`;
	const result = await req.query(`
		SET NOCOUNT ON;
		-- bayar saat nota (langsung / DP) = sudah dibayar − pelunasan sesudahnya
		SELECT CONVERT(char(10), a.tgl, 23) AS d, 'N' AS src, UPPER(RTRIM(a.tipe_bayar)) AS metode,
		       SUM(ISNULL(a.payment, 0) - ISNULL(p.pay, 0)) AS amt, COUNT(*) AS n
		FROM dbo.T_TOKO1 a
		OUTER APPLY (SELECT SUM(x.payment) AS pay FROM dbo.T_PAYMENT x
		             WHERE x.site_id = a.site_id AND x.bukti_ref = a.bukti AND ISNULL(x.tipe_bayar, '') <> 'BATAL') p
		WHERE a.tgl >= @from AND a.tgl < @to
		  AND ${nota}
		  AND ISNULL(a.payment, 0) - ISNULL(p.pay, 0) <> 0
		GROUP BY CONVERT(char(10), a.tgl, 23), UPPER(RTRIM(a.tipe_bayar))

		UNION ALL

		-- pelunasan hutang pada tanggal bayar (nota boleh dari tahun sebelumnya)
		SELECT CONVERT(char(10), x.tgl, 23), 'P', UPPER(ISNULL(RTRIM(x.tipe_bayar), '')), SUM(ISNULL(x.payment, 0)), COUNT(*)
		FROM dbo.T_PAYMENT x
		JOIN dbo.T_TOKO1 a ON a.site_id = x.site_id AND a.bukti = x.bukti_ref
		WHERE x.tgl >= @from AND x.tgl < @to
		  AND ISNULL(x.tipe_bayar, '') <> 'BATAL'
		  AND ${nota}
		GROUP BY CONVERT(char(10), x.tgl, 23), UPPER(ISNULL(RTRIM(x.tipe_bayar), ''));`);
	const now = new Date();
	return {
		year: y,
		asOf: y === now.getFullYear() ? `${y}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` : null,
		rows: (result.recordset as Record<string, unknown>[]).map((r) => [String(r.d), r.src === 'P' ? 'P' : 'N', String(r.metode ?? '').trim(), Math.round(Number(r.amt) || 0), Number(r.n) || 0])
	};
}
