/**
 * Perbandingan penjualan menjelang Idul Fitri (Toko): periode tahun terpilih vs periode tahun lalu, tanggal bebas dipilih
 * (default di halaman: 120 hari / LEBARAN_DAYS sebelum hari raya, s.d. H-1). Kedua periode disejajarkan per "hari ke-n dari akhir
 * periode" (1 = tanggal akhir) supaya bulan yang sama menjelang hari raya dibandingkan walau tanggal kalendernya bergeser.
 * Aturan nota, toko & brand sama dengan Report Penjualan (nota JUAL + KIRIM MP, tanpa batal, toko EQUALTREV, brand dalam cakupan).
 */
import type { SessionUser } from '#lib/domain/types.ts';
import { AuthError } from './auth/users.ts';
import { request, sql } from './db.ts';
import { EQUAL_TOKO_IDS } from './equal.ts';
import { brandScope, brandWhere } from './master/service.ts';
import { REPORT_PENJUALAN_PATH } from './toko-report-penjualan.ts';
import { tokoReportParams } from './toko-report-supplier.ts';

/** panjang periode paling lama (hari) */
export const LEBARAN_MAX_DAYS = 400;

export interface LebaranReport {
	year: number;
	/** periode tahun terpilih & tahun lalu (YYYY-MM-DD, keduanya ikut) */
	from: string;
	to: string;
	prevFrom: string;
	prevTo: string;
	/** sehari sesudah tanggal akhir periode (= tanggal Idul Fitri bila periode default): hari ke-n = n hari sebelum tanggal ini */
	lebaran: string;
	prevLebaran: string;
	/** panjang periode (hari) tahun terpilih & tahun lalu */
	days: number;
	prevDays: number;
	/** hari ini (YYYY-MM-DD): hari sesudahnya di periode tahun terpilih belum terjadi */
	asOf: string;
	/** [0 = tahun terpilih / 1 = tahun lalu, hari ke-n dari akhir periode (1 = tanggal akhir), kategori, qty, nilai jual Rp] */
	rows: [0 | 1, number, string, number, number][];
}

const pad = (n: number) => String(n).padStart(2, '0');
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

const dayMs = 86_400_000;
const addDay = (s: string, n: number) => new Date(Date.parse(s + 'T00:00:00Z') + n * dayMs).toISOString().slice(0, 10);
/** jumlah hari from s.d. to (keduanya ikut) */
const span = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / dayMs) + 1;

function period(from: unknown, to: unknown, name: string): [string, string] {
	if (!isDate(from) || !isDate(to)) throw new AuthError(`Periode ${name} tidak valid`);
	const n = span(from, to);
	if (n < 1) throw new AuthError(`Periode ${name}: tanggal awal harus sebelum tanggal akhir`);
	if (n > LEBARAN_MAX_DAYS) throw new AuthError(`Periode ${name} paling lama ${LEBARAN_MAX_DAYS} hari`);
	return [from, to];
}

export async function tokoLebaran(user: SessionUser, year: unknown, selectedStore: unknown, from: unknown, to: unknown, prevFrom: unknown, prevTo: unknown): Promise<LebaranReport> {
	const { y, store } = tokoReportParams(user, REPORT_PENJUALAN_PATH, 'Report Penjualan', year, selectedStore);
	const [f, t] = period(from, to, String(y));
	const [pf, pt] = period(prevFrom, prevTo, String(y - 1));
	const lebaran = addDay(t, 1);
	const prevLebaran = addDay(pt, 1);

	const req = await request();
	req.input('f', sql.Date, f);
	req.input('lb', sql.Date, lebaran);
	req.input('fp', sql.Date, pf);
	req.input('lbp', sql.Date, prevLebaran);
	req.input('store', sql.VarChar(5), store);
	const brand = brandWhere(req, 'p.brand_id', false, brandScope(user));
	const nota = `a.tipe_trans IN ('JUAL', 'KIRIM MP')
		  AND UPPER(ISNULL(a.tipe_bayar, '')) <> 'BATAL'
		  AND (@store = '' OR RTRIM(a.toko_id) = @store)
		  AND a.toko_id IN ${EQUAL_TOKO_IDS}`;
	// dua periode diambil terpisah (boleh tumpang tindih); d = hari ke-n dari akhir periode (1 = tanggal akhir)
	const result = await req.query(`
		SET NOCOUNT ON;
		SELECT a.site_id, a.bukti, 0 AS yi, DATEDIFF(DAY, a.tgl, @lb) AS d
		INTO #n FROM dbo.T_TOKO1 a
		WHERE a.tgl >= @f AND a.tgl < @lb AND ${nota};
		INSERT INTO #n
		SELECT a.site_id, a.bukti, 1, DATEDIFF(DAY, a.tgl, @lbp) FROM dbo.T_TOKO1 a
		WHERE a.tgl >= @fp AND a.tgl < @lbp AND ${nota};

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
		from: f,
		to: t,
		prevFrom: pf,
		prevTo: pt,
		lebaran,
		prevLebaran,
		days: span(f, t),
		prevDays: span(pf, pt),
		asOf: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
		rows: (result.recordset as Record<string, any>[]).map((r) => [Number(r.yi) as 0 | 1, Number(r.d), String(r.kat), Number(r.qty) || 0, Math.round(Number(r.amt) || 0)])
	};
}
