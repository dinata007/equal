/**
 * Barang diterima toko per hari & kategori untuk Dashboard (kartu Terima & Penjualan). Hanya baca, dari tabel aplikasi lama.
 * Terima = qty nota TERIMA toko (T_TOKO1/2) menurut tanggal nota, nilai = qty × M_PRODUK.hjual (= harga beli); aturan sama dengan
 * Barang masuk di stok-bulanan.ts. Retur tidak dikurangkan. Disaring toko & cakupan brand.
 */
import type { SessionUser } from '#lib/domain/types.ts';
import { AuthError } from './auth/users.ts';
import { request } from './db.ts';
import { EQUAL_TOKO_IDS } from './equal.ts';
import { brandScope, brandWhere } from './master/service.ts';

export interface TerimaData {
	at: string;
	/** [tanggal, kategori, qty, nilai] */
	rows: [string, string, number, number][];
}

const TTL = 5 * 60_000;
const MIN_FRESH = 15_000;
/** periode Dashboard + periode pembandingnya */
const MAX_SPAN_DAYS = 800;
const cache = new Map<string, { at: number; data: Promise<TerimaData> }>();
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

async function run(from: string, to: string, scope: string[] | null): Promise<TerimaData> {
	const req = await request();
	req.input('pf', from);
	req.input('pt', to);
	const brand = brandWhere(req, 'p.brand_id', false, scope);
	const r = await req.query(`
		SET NOCOUNT ON;
		DECLARE @f date = CAST(@pf AS date), @t date = DATEADD(DAY, 1, CAST(@pt AS date));
		SELECT CONVERT(char(10), g.tgl, 23) d, RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-')) cat,
		       SUM(l.qty) qty, SUM(l.qty * ISNULL(p.hjual, 0)) nilai
		FROM T_TOKO1 g
		JOIN T_TOKO2 l ON l.site_id = g.site_id AND l.bukti = g.bukti
		JOIN M_PRODUK p ON p.produk_id = l.produk_id
		LEFT JOIN M_PRODUK_DEPT k ON k.grup_dept = p.grup_dept
		WHERE g.tgl >= @f AND g.tgl < @t AND g.toko_id IN ${EQUAL_TOKO_IDS}
		  AND g.tipe_trans IN ('TERIMA', 'TERIMA TOKO') AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL' AND ${brand}
		GROUP BY CONVERT(char(10), g.tgl, 23), RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-'));`);
	return {
		at: new Date().toISOString(),
		rows: (r.recordset as Record<string, any>[]).map((x) => [x.d, x.cat, +x.qty || 0, Math.round(+x.nilai || 0)] as TerimaData['rows'][number])
	};
}

export async function terimaToko(user: SessionUser, from: unknown, to: unknown, fresh: boolean): Promise<TerimaData> {
	if (!user.admin && !user.menus.some((m) => m.startsWith('/inventory/'))) throw new AuthError('Anda tidak punya akses ke data barang masuk', 403);
	if (!isDate(from) || !isDate(to) || from > to || (Date.parse(to) - Date.parse(from)) / 864e5 > MAX_SPAN_DAYS) throw new AuthError('Rentang tanggal tidak valid');
	const scope = brandScope(user);
	const key = `${from}|${to}|${scope?.slice().sort().join(',') ?? '*'}`;
	const hit = cache.get(key);
	if (hit && Date.now() - hit.at < (fresh ? MIN_FRESH : TTL)) return hit.data;
	const entry = { at: Date.now(), data: run(from, to, scope) };
	cache.set(key, entry);
	entry.data.catch(() => cache.get(key) === entry && cache.delete(key));
	if (cache.size > 50) cache.delete(cache.keys().next().value!);
	return entry.data;
}
