/**
 * Bantuan report toko per tahun: cek akses & parameter (tokoReportParams), daftar tahun penjualan,
 * dan jumlah customer yang membeli per bulan (dipakai Report Customer).
 */
import type { SessionUser } from '#lib/domain/types.ts';
import { AuthError } from './auth/users.ts';
import { request, sql } from './db.ts';
import { EQUAL_TOKO_IDS } from './equal.ts';

export const REPORT_SUPPLIER_PATH = '/toko/report/report-supplier';

/** tahun yang punya penjualan (butuh parameter @store); terbaru dulu */
export const SALES_YEARS_SQL = `
		SELECT DISTINCT YEAR(a.tgl) AS y
		FROM dbo.T_TOKO1 a
		WHERE a.tipe_trans IN ('JUAL', 'KIRIM MP') AND UPPER(ISNULL(a.tipe_bayar, '')) <> 'BATAL' AND a.tgl IS NOT NULL
		  AND (@store = '' OR RTRIM(a.toko_id) = @store)
		  AND a.toko_id IN ${EQUAL_TOKO_IDS}
		ORDER BY y DESC`;

export interface CustomerYearReport {
	year: number;
	/** tahun yang punya data penjualan, terbaru dulu */
	years: number[];
	/** jumlah customer berbeda yang membeli, Januari (indeks 0) s.d. Desember (indeks 11) */
	months: number[];
	/** jumlah customer berbeda dalam setahun (customer yang membeli di beberapa bulan dihitung sekali) */
	yearTotal: number;
}

/** cek akses menu, tahun & toko untuk report toko per tahun (Report Supplier, Report Penjualan) */
export function tokoReportParams(user: SessionUser, path: string, name: string, year: unknown, selectedStore: unknown) {
	if (!user.admin && !user.menus.includes(path)) throw new AuthError(`Anda tidak punya akses ke ${name}`, 403);
	const y = Number(year);
	if (!Number.isInteger(y) || y < 2000 || y > 2100) throw new AuthError('Tahun tidak valid');

	// pengguna yang terikat toko hanya melihat tokonya sendiri (sama seperti menu Penjualan)
	const assignedStore = user.admin ? '' : (user.storeId ?? '');
	const requestedStore = typeof selectedStore === 'string' ? selectedStore.trim() : '';
	if (requestedStore.length > 5) throw new AuthError('Kode toko tidak valid');
	if (assignedStore && requestedStore && requestedStore !== assignedStore) throw new AuthError('Anda tidak punya akses ke toko ini', 403);
	return { y, store: assignedStore || requestedStore };
}

/**
 * jumlah customer berbeda yang membeli per bulan & setahun (kartu & tabel Jumlah Customer di Report Customer).
 * `access` = menu yang memberi hak lihat.
 */
export async function tokoCustomerPerBulan(
	user: SessionUser,
	year: unknown,
	selectedStore: unknown,
	access: { path: string; name: string }
): Promise<CustomerYearReport> {
	const { y, store } = tokoReportParams(user, access.path, access.name, year, selectedStore);
	const req = await request();
	req.input('from', sql.Date, `${y}-01-01`);
	req.input('to', sql.Date, `${y + 1}-01-01`);
	req.input('store', sql.VarChar(5), store);
	const result = await req.query(`
		SET NOCOUNT ON;
		WITH Sales AS (
			SELECT DISTINCT RTRIM(a.site_id) + ':' + RTRIM(ISNULL(a.cust_id, '')) AS customer, MONTH(a.tgl) AS m
			FROM dbo.T_TOKO1 a
			WHERE a.tgl >= @from AND a.tgl < @to
			  AND a.tipe_trans IN ('JUAL', 'KIRIM MP')
			  AND UPPER(ISNULL(a.tipe_bayar, '')) <> 'BATAL'
			  AND (@store = '' OR RTRIM(a.toko_id) = @store)
			  AND a.toko_id IN ${EQUAL_TOKO_IDS}
			  AND EXISTS (SELECT 1 FROM dbo.T_TOKO2 l WHERE l.site_id = a.site_id AND l.bukti = a.bukti AND ISNULL(l.qty, 0) <> 0)
		)
		SELECT ${Array.from({ length: 12 }, (_, i) => `COUNT(DISTINCT CASE WHEN m = ${i + 1} THEN customer END) AS m${i + 1}`).join(', ')},
		       COUNT(DISTINCT customer) AS year_total
		FROM Sales;

		${SALES_YEARS_SQL};`);
	const [counts, years] = result.recordsets as unknown as Record<string, any>[][];
	const c = counts[0] ?? {};
	return {
		year: y,
		years: years.map((r) => Number(r.y)).filter(Number.isInteger),
		months: Array.from({ length: 12 }, (_, i) => +c[`m${i + 1}`] || 0),
		yearTotal: +c.year_total || 0
	};
}
