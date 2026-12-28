import type { SessionUser } from '#lib/domain/types.ts';
import { AuthError } from './auth/users.ts';
import { request, sql } from './db.ts';
import { EQUAL_TOKO_IDS, TOKO_PARAHYANGAN } from './equal.ts';
import { brandScope, brandWhere } from './master/service.ts';

export interface TokoStockRow {
	id: string;
	code: string;
	name: string;
	unit: string;
	price: number;
	open: number;
	in: number;
	out: number;
	close: number;
	/** atribut produk untuk pivot: kategori (M_PRODUK_DEPT), department (M_PRODUK_DEPT2), bahan, warna, size */
	kat: string;
	dept: string;
	bahan: string;
	warna: string;
	size: string;
}

export interface TokoStockMutation {
	ready: boolean;
	rows: TokoStockRow[];
}

export interface TokoStockCard {
	ready: boolean;
	item: { id: string; code: string; name: string; unit: string; price: number } | null;
	opening: number;
	rows: { date: string; no: string; label: string; qty: number; bal: number }[];
	totIn: number;
	totOut: number;
	closing: number;
}

const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const MAX_SPAN_DAYS = 630;

function reportParams(user: SessionUser, from: unknown, to: unknown) {
	if (!user.admin && !user.menus.some((m) => m === '/toko/report/mutasi-stok' || m === '/toko/report/kartu-stok'))
		throw new AuthError('Anda tidak punya akses ke laporan stok toko', 403);
	if (!isDate(from) || !isDate(to) || from > to || (Date.parse(to) - Date.parse(from)) / 864e5 > MAX_SPAN_DAYS)
		throw new AuthError('Rentang tanggal tidak valid');
	return { from, to, scope: brandScope(user) };
}

function storeValue(store: unknown) {
	const value = String(store ?? '').trim();
	if (value.length > 5) throw new AuthError('Kode toko tidak valid');
	return value;
}

const MOVEMENT_QTY = `CASE
	WHEN g.tipe_trans IN ('TERIMA', 'TERIMA TOKO') THEN l.qty
	WHEN g.tipe_trans IN ('RETUR', 'RETUR TOKO') THEN -l.qty
	WHEN g.tipe_trans IN ('JUAL', 'KIRIM MP')
	 AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL' THEN -l.qty
	WHEN g.tipe_trans IN ('RETUR JUAL', 'RETUR MP')
	 AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL' THEN l.qty
	WHEN g.tipe_trans = 'KOREKSI PLUS' THEN l.qty
	WHEN g.tipe_trans = 'KOREKSI MIN' THEN -l.qty
	ELSE 0
END`;

/** Mutasi Stok Toko: hanya toko EQUALTREV Parahyangan (T002); pilihan toko dari halaman diabaikan */
export async function tokoStockMutation(user: SessionUser, from: unknown, to: unknown, _store: unknown, onlyMoving: boolean): Promise<TokoStockMutation> {
	const p = reportParams(user, from, to);
	const storeId = TOKO_PARAHYANGAN;
	const req = await request();
	req.input('pf', sql.Date, p.from);
	req.input('pt', sql.Date, p.to);
	req.input('store', sql.VarChar(5), storeId);
	req.input('moving', sql.Bit, onlyMoving);
	const brand = brandWhere(req, 'p.brand_id', false, p.scope);
	const result = await req.query(`
		SET NOCOUNT ON;
		DECLARE @anchor date = DATEFROMPARTS(YEAR(@pf), MONTH(@pf), 1),
		        @end date = DATEADD(DAY, 1, @pt);
		SELECT CAST(CASE WHEN EXISTS (
			SELECT 1 FROM S_AWAL_TOKO a
			WHERE CAST(a.periode AS date) = @anchor AND (@store = '' OR a.toko_id = @store) AND a.toko_id IN ${EQUAL_TOKO_IDS}
		) THEN 1 ELSE 0 END AS bit) ready;

		;WITH StoreOpening AS (
			SELECT a.toko_id, a.produk_id, SUM(a.qty) qty
			FROM S_AWAL_TOKO a
			WHERE CAST(a.periode AS date) = @anchor AND (@store = '' OR a.toko_id = @store) AND a.toko_id IN ${EQUAL_TOKO_IDS}
			GROUP BY a.toko_id, a.produk_id
		),
		StoreIds AS (SELECT DISTINCT toko_id FROM StoreOpening),
		Movement AS (
			SELECT l.produk_id,
			       SUM(CASE WHEN g.tgl < @pf THEN ${MOVEMENT_QTY} ELSE 0 END) before_qty,
			       SUM(CASE WHEN g.tgl >= @pf THEN CASE WHEN ${MOVEMENT_QTY} > 0 THEN ${MOVEMENT_QTY} ELSE 0 END ELSE 0 END) in_qty,
			       SUM(CASE WHEN g.tgl >= @pf THEN CASE WHEN ${MOVEMENT_QTY} < 0 THEN -(${MOVEMENT_QTY}) ELSE 0 END ELSE 0 END) out_qty
			FROM T_TOKO1 g
			JOIN T_TOKO2 l ON l.site_id = g.site_id AND l.bukti = g.bukti
			WHERE g.tgl >= @anchor AND g.tgl < @end
			  AND g.tipe_trans IN ('TERIMA', 'TERIMA TOKO', 'RETUR', 'RETUR TOKO', 'JUAL', 'KIRIM MP', 'RETUR JUAL', 'RETUR MP', 'KOREKSI PLUS', 'KOREKSI MIN') AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL'
			  AND EXISTS (SELECT 1 FROM StoreIds s WHERE s.toko_id = g.toko_id)
			GROUP BY l.produk_id
		),
		Opening AS (
			SELECT produk_id, SUM(qty) qty FROM StoreOpening GROUP BY produk_id
		)
		SELECT RTRIM(p.produk_id) id, RTRIM(p.produk_id) code, RTRIM(ISNULL(p.nama, '')) name,
		       CAST('pcs' AS varchar(10)) unit, ISNULL(p.hjual, 0) price,
		       ISNULL(o.qty, 0) + ISNULL(m.before_qty, 0) [open],
		       ISNULL(m.in_qty, 0) [in], ISNULL(m.out_qty, 0) [out],
		       ISNULL(o.qty, 0) + ISNULL(m.before_qty, 0) + ISNULL(m.in_qty, 0) - ISNULL(m.out_qty, 0) [close],
		       RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-')) kat,
		       LTRIM(RTRIM(COALESCE(d2.nama, NULLIF(RTRIM(p.dept_id), ''), '-'))) dept,
		       LTRIM(RTRIM(COALESCE(bh.nama, NULLIF(RTRIM(p.bahan_id), ''), '-'))) bahan,
		       LTRIM(RTRIM(COALESCE(w.nama, NULLIF(RTRIM(p.warna_id), ''), '-'))) warna,
		       LTRIM(RTRIM(COALESCE(sz.nama, NULLIF(RTRIM(p.size_id), ''), '-'))) size
		FROM M_PRODUK p
		LEFT JOIN Opening o ON o.produk_id = p.produk_id
		LEFT JOIN Movement m ON m.produk_id = p.produk_id
		LEFT JOIN M_PRODUK_DEPT k ON k.grup_dept = p.grup_dept
		LEFT JOIN M_PRODUK_DEPT2 d2 ON d2.grup_dept = p.grup_dept AND d2.dept_id = p.dept_id
		LEFT JOIN M_PRODUK_BAHAN bh ON bh.bahan_id = p.bahan_id
		LEFT JOIN M_PRODUK_WARNA w ON w.warna_id = p.warna_id
		LEFT JOIN M_PRODUK_SIZE sz ON sz.size_id = p.size_id
		WHERE ${brand}
		  AND (ISNULL(o.qty, 0) <> 0 OR ISNULL(m.before_qty, 0) <> 0 OR ISNULL(m.in_qty, 0) <> 0 OR ISNULL(m.out_qty, 0) <> 0)
		  AND (@moving = 0 OR ISNULL(m.in_qty, 0) <> 0 OR ISNULL(m.out_qty, 0) <> 0)
		ORDER BY p.produk_id;`);
	const [status, records] = result.recordsets as unknown as Record<string, any>[][];
	return {
		ready: !!status[0]?.ready,
		rows: records.map((r) => ({
			id: String(r.id).trim(),
			code: String(r.code).trim(),
			name: String(r.name).trim(),
			unit: String(r.unit),
			price: +r.price || 0,
			open: +r.open || 0,
			in: +r.in || 0,
			out: +r.out || 0,
			close: +r.close || 0,
			kat: String(r.kat ?? '-').trim() || '-',
			dept: String(r.dept ?? '-').trim() || '-',
			bahan: String(r.bahan ?? '-').trim() || '-',
			warna: String(r.warna ?? '-').trim() || '-',
			size: String(r.size ?? '-').trim() || '-'
		}))
	};
}

export async function tokoStockProducts(user: SessionUser, query: unknown) {
	if (!user.admin && !user.menus.some((m) => m === '/toko/report/mutasi-stok' || m === '/toko/report/kartu-stok'))
		throw new AuthError('Anda tidak punya akses ke laporan stok toko', 403);
	const q = String(query ?? '').trim();
	if (q.length < 2 || q.length > 50) throw new AuthError('Masukkan minimal 2 karakter untuk mencari produk');
	const req = await request();
	req.input('q', sql.VarChar(50), `%${q}%`);
	req.input('prefix', sql.VarChar(50), `${q}%`);
	const brand = brandWhere(req, 'p.brand_id', false, brandScope(user));
	const result = await req.query(`
		SELECT TOP (30) RTRIM(p.produk_id) id, RTRIM(p.produk_id) code, RTRIM(ISNULL(p.nama, '')) name
		FROM M_PRODUK p
		WHERE ${brand} AND (p.produk_id LIKE @prefix OR p.nama LIKE @q)
		ORDER BY CASE WHEN p.produk_id LIKE @prefix THEN 0 ELSE 1 END, p.produk_id;`);
	return result.recordset.map((r) => ({ id: String(r.id).trim(), code: String(r.code).trim(), name: String(r.name).trim() }));
}

export async function tokoStockCard(user: SessionUser, item: unknown, from: unknown, to: unknown, store: unknown): Promise<TokoStockCard> {
	const p = reportParams(user, from, to);
	const itemId = String(item ?? '').trim();
	if (!itemId || itemId.length > 20) throw new AuthError('Produk tidak valid');
	const storeId = storeValue(store);
	const req = await request();
	req.input('pf', sql.Date, p.from);
	req.input('pt', sql.Date, p.to);
	req.input('store', sql.VarChar(5), storeId);
	req.input('item', sql.VarChar(20), itemId);
	const brand = brandWhere(req, 'p.brand_id', false, p.scope);
	const result = await req.query(`
		SET NOCOUNT ON;
		DECLARE @anchor date = DATEFROMPARTS(YEAR(@pf), MONTH(@pf), 1),
		        @end date = DATEADD(DAY, 1, @pt);
		SELECT RTRIM(p.produk_id) id, RTRIM(p.produk_id) code, RTRIM(ISNULL(p.nama, '')) name,
		       CAST('pcs' AS varchar(10)) unit, ISNULL(p.hjual, 0) price
		FROM M_PRODUK p WHERE p.produk_id = @item AND ${brand};

		SELECT CAST(CASE WHEN EXISTS (
			SELECT 1 FROM S_AWAL_TOKO a
			WHERE CAST(a.periode AS date) = @anchor AND (@store = '' OR a.toko_id = @store) AND a.toko_id IN ${EQUAL_TOKO_IDS}
		) THEN 1 ELSE 0 END AS bit) ready,
		ISNULL(SUM(a.qty), 0) opening
		FROM S_AWAL_TOKO a
		WHERE CAST(a.periode AS date) = @anchor AND (@store = '' OR a.toko_id = @store) AND a.toko_id IN ${EQUAL_TOKO_IDS} AND a.produk_id = @item;

		;WITH StoreOpening AS (
			SELECT a.toko_id FROM S_AWAL_TOKO a
			WHERE CAST(a.periode AS date) = @anchor AND (@store = '' OR a.toko_id = @store) AND a.toko_id IN ${EQUAL_TOKO_IDS}
			GROUP BY a.toko_id
		)
		SELECT CONVERT(char(10), g.tgl, 23) date,
		       CASE WHEN @store = '' THEN RTRIM(ISNULL(g.toko_id, '')) + '/' + RTRIM(g.bukti) ELSE RTRIM(g.bukti) END no,
		       g.tipe_trans label,
		       SUM(${MOVEMENT_QTY}) qty
		FROM T_TOKO1 g
		JOIN T_TOKO2 l ON l.site_id = g.site_id AND l.bukti = g.bukti
		WHERE l.produk_id = @item
		  AND g.tgl >= @anchor AND g.tgl < @end
		  AND g.tipe_trans IN ('TERIMA', 'TERIMA TOKO', 'RETUR', 'RETUR TOKO', 'JUAL', 'KIRIM MP', 'RETUR JUAL', 'RETUR MP', 'KOREKSI PLUS', 'KOREKSI MIN') AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL'
		  AND EXISTS (SELECT 1 FROM StoreOpening s WHERE s.toko_id = g.toko_id)
		GROUP BY CONVERT(char(10), g.tgl, 23), g.toko_id, g.site_id, g.bukti, g.tipe_trans
		HAVING SUM(${MOVEMENT_QTY}) <> 0
		ORDER BY date, CASE WHEN SUM(${MOVEMENT_QTY}) > 0 THEN 0 ELSE 1 END, no;`);
	const [products, balances, movements] = result.recordsets as unknown as Record<string, any>[][];
	const product = products[0];
	if (!product) throw new AuthError('Produk tidak tersedia dalam cakupan akun', 404);
	const ready = !!balances[0]?.ready;
	const rows: TokoStockCard['rows'] = [];
	let opening = +balances[0]?.opening || 0;
	let totIn = 0;
	let totOut = 0;
	for (const r of movements) {
		const qty = +r.qty || 0;
		const date = String(r.date);
		if (date < p.from) {
			opening += qty;
			continue;
		}
		if (qty > 0) totIn += qty;
		else totOut += -qty;
		rows.push({ date, no: String(r.no).trim(), label: String(r.label).trim(), qty, bal: 0 });
	}
	let balance = opening;
	for (const row of rows) row.bal = (balance += row.qty);
	return {
		ready,
		item: { id: String(product.id).trim(), code: String(product.code).trim(), name: String(product.name).trim(), unit: String(product.unit), price: +product.price || 0 },
		opening,
		rows,
		totIn,
		totOut,
		closing: opening + totIn - totOut
	};
}

export interface TokoTerimaJual {
	year: number;
	/** bulan terakhir yang ada (tahun berjalan = bulan ini) */
	months: number;
	/** nama kategori, urut penerimaan + jual terbesar */
	cats: string[];
	/**
	 * deret datar [indeks kategori, bulan 1–12, terima qty, terima Rp, jual qty, jual Rp, booking qty, booking Rp, stok akhir qty, stok akhir Rp, …] (10 angka per baris);
	 * jual = nota JUAL jenis bayar TRANSFER / UTANG (HUTANG), booking = nota JUAL lainnya (kosong / BOOKING / CASH); Rp = qty × harga beli
	 */
	rows: number[];
	/** jumlah angka per baris `rows` */
	stride: number;
	/** bulan pertama yang punya saldo awal (S_AWAL_TOKO); stok bulan sebelumnya tidak diketahui. 13 = tidak ada sama sekali */
	stokFrom: number;
}

/**
 * Penerimaan (nota TERIMA) vs penjualan (nota JUAL tanpa batal) per kategori per bulan dalam setahun, toko EQUALTREV Parahyangan
 * (sama dengan Mutasi Stok). Nilai Rp semuanya = qty × harga beli (M_PRODUK.hjual) supaya bisa dibandingkan.
 * Stok akhir bulan = saldo awal bulan (S_AWAL_TOKO) + semua mutasi bulan itu, sama dengan kolom Akhir di Mutasi Stok; bulan berjalan
 * s.d. hari ini. Bulan tanpa saldo awal melanjutkan stok akhir bulan sebelumnya.
 */
export async function tokoTerimaJual(user: SessionUser, year: unknown): Promise<TokoTerimaJual> {
	const y = Number(year);
	const now = new Date();
	if (!Number.isInteger(y) || y < 2000 || y > now.getFullYear()) throw new AuthError('Tahun tidak valid');
	const p = reportParams(user, `${y}-01-01`, `${y}-12-31`);
	const req = await request();
	req.input('from', sql.Date, `${y}-01-01`);
	req.input('to', sql.Date, `${y + 1}-01-01`);
	req.input('besok', sql.Date, new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + 1)).toISOString().slice(0, 10));
	req.input('store', sql.VarChar(5), TOKO_PARAHYANGAN);
	const brand = brandWhere(req, 'p.brand_id', false, p.scope);
	const result = await req.query(`
		SET NOCOUNT ON;
		SELECT RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-')) kat, MONTH(g.tgl) m,
		       SUM(CASE WHEN g.tgl < @besok THEN ${MOVEMENT_QTY} ELSE 0 END) net_q,
		       SUM(CASE WHEN g.tgl < @besok THEN (${MOVEMENT_QTY}) * ISNULL(p.hjual, 0) ELSE 0 END) net_n,
		       SUM(CASE WHEN g.tipe_trans IN ('TERIMA', 'TERIMA TOKO') THEN l.qty ELSE 0 END) terima_q,
		       SUM(CASE WHEN g.tipe_trans IN ('TERIMA', 'TERIMA TOKO') THEN l.qty * ISNULL(p.hjual, 0) ELSE 0 END) terima_n,
		       SUM(CASE WHEN g.tipe_trans IN ('JUAL', 'KIRIM MP') AND UPPER(LTRIM(RTRIM(ISNULL(g.tipe_bayar, '')))) IN ('TRANSFER', 'UTANG', 'HUTANG') THEN l.qty ELSE 0 END) jual_q,
		       SUM(CASE WHEN g.tipe_trans IN ('JUAL', 'KIRIM MP') AND UPPER(LTRIM(RTRIM(ISNULL(g.tipe_bayar, '')))) IN ('TRANSFER', 'UTANG', 'HUTANG') THEN l.qty * ISNULL(p.hjual, 0) ELSE 0 END) jual_n,
		       SUM(CASE WHEN g.tipe_trans IN ('JUAL', 'KIRIM MP') AND NOT UPPER(LTRIM(RTRIM(ISNULL(g.tipe_bayar, '')))) IN ('TRANSFER', 'UTANG', 'HUTANG') THEN l.qty ELSE 0 END) booking_q,
		       SUM(CASE WHEN g.tipe_trans IN ('JUAL', 'KIRIM MP') AND NOT UPPER(LTRIM(RTRIM(ISNULL(g.tipe_bayar, '')))) IN ('TRANSFER', 'UTANG', 'HUTANG') THEN l.qty * ISNULL(p.hjual, 0) ELSE 0 END) booking_n
		FROM T_TOKO1 g
		JOIN T_TOKO2 l ON l.site_id = g.site_id AND l.bukti = g.bukti
		JOIN M_PRODUK p ON p.produk_id = l.produk_id
		LEFT JOIN M_PRODUK_DEPT k ON k.grup_dept = p.grup_dept
		WHERE g.tgl >= @from AND g.tgl < @to
		  AND g.toko_id = @store
		  AND g.tipe_trans IN ('TERIMA', 'TERIMA TOKO', 'RETUR', 'RETUR TOKO', 'JUAL', 'KIRIM MP', 'RETUR JUAL', 'RETUR MP', 'KOREKSI PLUS', 'KOREKSI MIN')
		  AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL'
		  AND ${brand}
		GROUP BY RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-')), MONTH(g.tgl);

		-- saldo awal tiap bulan
		SELECT RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-')) kat, MONTH(a.periode) m,
		       SUM(a.qty) q, SUM(a.qty * ISNULL(p.hjual, 0)) n
		FROM S_AWAL_TOKO a
		JOIN M_PRODUK p ON p.produk_id = a.produk_id
		LEFT JOIN M_PRODUK_DEPT k ON k.grup_dept = p.grup_dept
		WHERE a.periode >= @from AND a.periode < @to AND DAY(a.periode) = 1
		  AND a.toko_id = @store
		  AND ${brand}
		GROUP BY RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-')), MONTH(a.periode);`);
	const [recs, awal] = result.recordsets as unknown as Record<string, any>[][];
	const months = y === now.getFullYear() ? now.getMonth() + 1 : 12;
	const weight = new Map<string, number>();
	for (const r of recs) weight.set(String(r.kat), (weight.get(String(r.kat)) ?? 0) + Math.abs(+r.terima_q || 0) + Math.abs(+r.jual_q || 0) + Math.abs(+r.booking_q || 0));
	for (const r of awal) if (!weight.has(String(r.kat))) weight.set(String(r.kat), 0);
	const cats = [...weight.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
	const index = new Map(cats.map((k, i) => [k, i]));
	const mutasi = new Map(recs.map((r) => [`${index.get(String(r.kat))}|${Number(r.m)}`, r]));
	const saldo = new Map(awal.map((r) => [`${index.get(String(r.kat))}|${Number(r.m)}`, r]));
	const adaSaldo = new Set(awal.map((r) => Number(r.m)));
	const stokFrom = Math.min(13, ...adaSaldo);
	const rows: number[] = [];
	for (let c = 0; c < cats.length; c++) {
		let sq = 0;
		let sn = 0;
		for (let m = 1; m <= 12; m++) {
			const r = mutasi.get(`${c}|${m}`);
			if (adaSaldo.has(m)) {
				const s = saldo.get(`${c}|${m}`);
				sq = +s?.q || 0;
				sn = +s?.n || 0;
			}
			if (m >= stokFrom) {
				sq += +r?.net_q || 0;
				sn += +r?.net_n || 0;
			}
			const stok = m <= months;
			const v = [+r?.terima_q || 0, Math.round(+r?.terima_n || 0), +r?.jual_q || 0, Math.round(+r?.jual_n || 0), +r?.booking_q || 0, Math.round(+r?.booking_n || 0), stok ? sq : 0, stok ? Math.round(sn) : 0];
			if (v.some((x) => x !== 0)) rows.push(c, m, ...v);
		}
	}
	return { year: y, months, cats, rows, stride: 10, stokFrom };
}

export interface TokoJualTigaTahun {
	/** tahun terakhir (tahun periode Mutasi Stok); data = year−2 … year */
	year: number;
	/** hari ini (YYYY-MM-DD): bulan berjalan & sesudahnya belum lengkap */
	asOf: string;
	/** nama kategori, urut penjualan terbesar */
	cats: string[];
	/** deret datar [indeks kategori, hari ke-n sejak 1 Jan (year−2) (0 = 1 Jan), qty jual, …] (3 angka per baris) */
	rows: number[];
}

/**
 * Qty penjualan (nota JUAL tanpa batal) per kategori per hari selama 3 tahun (year−2 … year), toko EQUALTREV Parahyangan.
 * Dasar kartu Analisa Persiapan Produksi per Bulan di halaman Mutasi Stok: perkiraan kebutuhan dari tahun sebelumnya,
 * disejajarkan menurut hari Lebaran (harian supaya pergeseran tanggal Idul Fitri bisa dihitung per hari).
 */
export async function tokoJualTigaTahun(user: SessionUser, year: unknown): Promise<TokoJualTigaTahun> {
	const y = Number(year);
	const now = new Date();
	if (!Number.isInteger(y) || y < 2002 || y > now.getFullYear()) throw new AuthError('Tahun tidak valid');
	const p = reportParams(user, `${y}-01-01`, `${y}-12-31`);
	const req = await request();
	req.input('from', sql.Date, `${y - 2}-01-01`);
	req.input('to', sql.Date, `${y + 1}-01-01`);
	req.input('store', sql.VarChar(5), TOKO_PARAHYANGAN);
	const brand = brandWhere(req, 'p.brand_id', false, p.scope);
	const result = await req.query(`
		SET NOCOUNT ON;
		SELECT RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-')) kat, DATEDIFF(DAY, @from, g.tgl) d, SUM(l.qty) qty
		FROM T_TOKO1 g
		JOIN T_TOKO2 l ON l.site_id = g.site_id AND l.bukti = g.bukti
		JOIN M_PRODUK p ON p.produk_id = l.produk_id
		LEFT JOIN M_PRODUK_DEPT k ON k.grup_dept = p.grup_dept
		WHERE g.tgl >= @from AND g.tgl < @to
		  AND g.toko_id = @store
		  AND g.tipe_trans IN ('JUAL', 'KIRIM MP') AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL'
		  AND ${brand}
		GROUP BY RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-')), DATEDIFF(DAY, @from, g.tgl)
		HAVING SUM(l.qty) <> 0;`);
	const recs = result.recordset as Record<string, any>[];
	const weight = new Map<string, number>();
	for (const r of recs) weight.set(String(r.kat), (weight.get(String(r.kat)) ?? 0) + (+r.qty || 0));
	const cats = [...weight.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
	const index = new Map(cats.map((k, i) => [k, i]));
	const rows: number[] = [];
	for (const r of recs) rows.push(index.get(String(r.kat))!, Number(r.d), +r.qty || 0);
	const pad = (n: number) => String(n).padStart(2, '0');
	return { year: y, asOf: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, cats, rows };
}
