/**
 * Analisa persiapan produksi (Dashboard): penjualan periode & pembanding + stok toko akhir periode, dikelompokkan
 * per atribut produk (kategori, bahan, warna, size, jenis, aplikasi, gender, supplier, model). Hanya baca.
 * Aturan sama dengan Dashboard: toko EQUALTREV saja, brand produk dalam cakupan pengguna.
 * - penjualan: T_TOKO1/2 JUAL, JUAL OL, KIRIM MP (sama dengan /api/penjualan), qty per baris detail
 * - stok: saldo S_AWAL_TOKO awal bulan + mutasi TERIMA / RETUR / JUAL / RETUR JUAL / KOREKSI PLUS / KOREKSI MIN s.d. akhir periode (sama dengan /api/stok)
 * - tanggal terima: penerimaan (TERIMA) pertama tiap model di toko EQUALTREV, untuk umur produk
 */
import type { SessionUser } from '#lib/domain/types.ts';
import { AuthError } from './auth/users.ts';
import { request, sql } from './db.ts';
import { EQUAL_TOKO_IDS } from './equal.ts';
import { brandScope, brandWhere } from './master/service.ts';
import { senja } from './senja.ts';

export const DIMENSIONS = ['kategori', 'dept', 'deptShort', 'bahan', 'warna', 'size', 'jenis', 'aplikasi', 'gender', 'supplier', 'model'] as const;
export type Dimension = (typeof DIMENSIONS)[number];

/** [kode, nama, terjual periode ini (pcs), terjual pembanding (pcs), nilai periode ini, stok akhir (pcs), urutan] */
export type DimRow = [string, string, number, number, number, number, number];

export interface ProduksiData {
	at: string;
	/** tanggal posisi stok */
	stockDate: string;
	/** false bila saldo awal bulan stok belum ada */
	stockReady: boolean;
	dims: Record<Dimension, DimRow[]>;
	/**
	 * data pivot per artikel (atribut produk yang sama digabung): names[dim] = kamus nama atribut,
	 * facts = deret datar [indeks nama per atribut (urut `keys`)…, terjual pcs, terjual pembanding pcs, nilai terjual, stok pcs] (keys.length + 4 angka per baris)
	 */
	pivot: { keys: Dimension[]; names: Record<Dimension, string[]>; facts: number[] };
	/**
	 * semua model yang terjual periode ini atau masih ada stoknya:
	 * [kode model, nama, kategori, terjual pcs, nilai terjual, stok pcs, tgl pertama diterima toko, tgl jual terakhir (YYYY-MM-DD, s.d. akhir periode),
	 *  nama design (M_PRODUK_MODEL.nama), nama pendek]
	 */
	models: ModelRow[];
}

export type ModelRow = [string, string, string, number, number, number, string | null, string | null, string, string];

const TTL = 5 * 60_000;
const MIN_FRESH = 15_000;
const MAX_SPAN_DAYS = 720;
const cache = new Map<string, { at: number; data: Promise<ProduksiData> }>();
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

async function run(from: string, to: string, pfrom: string, pto: string, scope: string[] | null): Promise<ProduksiData> {
	const req = await request();
	req.input('f', sql.Date, from);
	req.input('t', sql.Date, to);
	req.input('pf', sql.Date, pfrom);
	req.input('pt', sql.Date, pto);
	const brand = brandWhere(req, 'p.brand_id', false, scope);
	const r = await req.query(`
		SET NOCOUNT ON;
		DECLARE @anchor date = DATEFROMPARTS(YEAR(@t), MONTH(@t), 1);

		-- penjualan per artikel: periode ini & pembanding
		SELECT b.produk_id,
		       SUM(CASE WHEN a.tgl >= @f AND a.tgl < DATEADD(DAY, 1, @t) THEN b.qty ELSE 0 END) qty_cur,
		       SUM(CASE WHEN a.tgl >= @pf AND a.tgl < DATEADD(DAY, 1, @pt) THEN b.qty ELSE 0 END) qty_prev,
		       SUM(CASE WHEN a.tgl >= @f AND a.tgl < DATEADD(DAY, 1, @t) THEN (b.qty * b.harga) - ISNULL(b.disc_rp, 0) ELSE 0 END) amt_cur
		INTO #sold
		FROM T_TOKO1 a JOIN T_TOKO2 b ON a.site_id = b.site_id AND a.bukti = b.bukti
		WHERE a.tipe_trans IN ('JUAL', 'KIRIM MP')
		  AND UPPER(ISNULL(a.tipe_bayar, '')) <> 'BATAL'
		  AND a.toko_id IN ${EQUAL_TOKO_IDS}
		  AND ((a.tgl >= @f AND a.tgl < DATEADD(DAY, 1, @t)) OR (a.tgl >= @pf AND a.tgl < DATEADD(DAY, 1, @pt)))
		GROUP BY b.produk_id;

		-- stok per artikel akhir periode
		SELECT produk_id, SUM(qty) qty INTO #stock FROM (
			SELECT a.produk_id, a.qty FROM S_AWAL_TOKO a
			WHERE CAST(a.periode AS date) = @anchor AND a.toko_id IN ${EQUAL_TOKO_IDS}
			UNION ALL
			SELECT l.produk_id,
			       CASE
			            WHEN g.tipe_trans IN ('TERIMA', 'TERIMA TOKO') THEN l.qty
			            WHEN g.tipe_trans IN ('RETUR', 'RETUR TOKO') THEN -l.qty
			            WHEN g.tipe_trans IN ('JUAL', 'KIRIM MP') AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL' THEN -l.qty
			            WHEN g.tipe_trans IN ('RETUR JUAL', 'RETUR MP') AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL' THEN l.qty
			            WHEN g.tipe_trans = 'KOREKSI PLUS' THEN l.qty
			            WHEN g.tipe_trans = 'KOREKSI MIN' THEN -l.qty
			            ELSE 0
			       END
			FROM T_TOKO1 g JOIN T_TOKO2 l ON l.site_id = g.site_id AND l.bukti = g.bukti
			WHERE g.tgl >= @anchor AND g.tgl < DATEADD(DAY, 1, @t)
			  AND g.toko_id IN ${EQUAL_TOKO_IDS}
			  AND g.tipe_trans IN ('TERIMA', 'TERIMA TOKO', 'RETUR', 'RETUR TOKO', 'JUAL', 'KIRIM MP', 'RETUR JUAL', 'RETUR MP', 'KOREKSI PLUS', 'KOREKSI MIN') AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL'
		) x GROUP BY produk_id;

		-- per artikel: tanggal pertama kali diterima toko (TERIMA) & tanggal jual terakhir, s.d. akhir periode
		SELECT l.produk_id,
		       MIN(CASE WHEN g.tipe_trans IN ('TERIMA', 'TERIMA TOKO') THEN g.tgl END) tgl_terima,
		       MAX(CASE WHEN g.tipe_trans IN ('JUAL', 'KIRIM MP') AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL' THEN g.tgl END) tgl_jual
		INTO #dates
		FROM T_TOKO1 g JOIN T_TOKO2 l ON l.site_id = g.site_id AND l.bukti = g.bukti
		WHERE g.tgl < DATEADD(DAY, 1, @t)
		  AND g.toko_id IN ${EQUAL_TOKO_IDS}
		  AND g.tipe_trans IN ('TERIMA', 'TERIMA TOKO', 'JUAL', 'KIRIM MP')
		GROUP BY l.produk_id;

		SELECT CASE WHEN EXISTS (SELECT 1 FROM S_AWAL_TOKO a WHERE CAST(a.periode AS date) = @anchor AND a.toko_id IN ${EQUAL_TOKO_IDS}) THEN CAST(1 AS bit) ELSE CAST(0 AS bit) END ready;

		-- per artikel + atributnya (hanya yang terjual atau masih ada stok)
		SELECT RTRIM(p.grup_dept) kat, RTRIM(ISNULL(d.nama, '-')) kat_n,
		       -- department: unik per kategori (M_PRODUK_DEPT2 = grup_dept + dept_id), nama sama dengan Report Penjualan
		       RTRIM(p.grup_dept) + '|' + RTRIM(ISNULL(p.dept_id, '')) dpt, LTRIM(RTRIM(COALESCE(d2.nama, NULLIF(RTRIM(p.dept_id), ''), '-'))) dpt_n,
		       -- nama pendek department (kode kelompok, mis. ALT): dijumlah tersendiri per kategori
		       RTRIM(p.grup_dept) + '|' + LTRIM(RTRIM(ISNULL(d2.nama_pendek, ''))) dnp, COALESCE(NULLIF(LTRIM(RTRIM(d2.nama_pendek)), ''), '-') dnp_n,
		       RTRIM(ISNULL(d.nama, '-')) + ' › ' + COALESCE(NULLIF(LTRIM(RTRIM(d2.nama_pendek)), ''), '-') dnp_kn,
		       -- nama department sama bisa ada di beberapa kategori: di ringkasan ditulis "Kategori › Department"
		       RTRIM(ISNULL(d.nama, '-')) + ' › ' + LTRIM(RTRIM(COALESCE(d2.nama, NULLIF(RTRIM(p.dept_id), ''), '-'))) dpt_kn,
		       RTRIM(p.bahan_id) bhn, RTRIM(ISNULL(bh.nama, '-')) bhn_n,
		       RTRIM(p.warna_id) wrn, RTRIM(ISNULL(w.nama, '-')) wrn_n,
		       RTRIM(p.size_id) sz, RTRIM(ISNULL(sz.nama, '-')) sz_n, ISNULL(sz.urut, 999) sz_u,
		       RTRIM(p.jenis_id) jns, RTRIM(ISNULL(j.nama, '-')) jns_n,
		       RTRIM(p.aps_id) aps, RTRIM(ISNULL(ap.nama, '-')) aps_n,
		       RTRIM(p.gender_id) gnd, RTRIM(ISNULL(g.nama, '-')) gnd_n,
		       -- supplier: kode di artikel (M_PRODUK, umumnya kosong) atau di model (M_PRODUK_MODEL)
		       COALESCE(NULLIF(RTRIM(p.supp_id), ''), RTRIM(m.supp_id), '') sup,
		       RTRIM(COALESCE(sp.nama, NULLIF(RTRIM(p.supp_id), ''), NULLIF(RTRIM(m.supp_id), ''), 'Tanpa supplier')) sup_n,
		       RTRIM(p.model_id) mdl,
		       RTRIM(COALESCE(NULLIF(RTRIM(m.model_id_lama), ''), NULLIF(RTRIM(m.model_produk), ''), m.nama, p.model_id)) mdl_n,
		       RTRIM(ISNULL(m.nama, '')) mdl_nama, RTRIM(ISNULL(m.nama_pendek, '')) mdl_np,
		       SUM(ISNULL(s.qty_cur, 0)) qty_cur, SUM(ISNULL(s.qty_prev, 0)) qty_prev, SUM(ISNULL(s.amt_cur, 0)) amt_cur, SUM(ISNULL(k.qty, 0)) stock,
		       CONVERT(char(10), MIN(dt.tgl_terima), 23) tgl_terima, CONVERT(char(10), MAX(dt.tgl_jual), 23) tgl_jual
		FROM M_PRODUK p
		LEFT JOIN #sold s ON s.produk_id = p.produk_id
		LEFT JOIN #stock k ON k.produk_id = p.produk_id
		LEFT JOIN #dates dt ON dt.produk_id = p.produk_id
		LEFT JOIN M_PRODUK_DEPT d ON d.grup_dept = p.grup_dept
		LEFT JOIN M_PRODUK_DEPT2 d2 ON d2.grup_dept = p.grup_dept AND d2.dept_id = p.dept_id
		LEFT JOIN M_PRODUK_BAHAN bh ON bh.bahan_id = p.bahan_id
		LEFT JOIN M_PRODUK_WARNA w ON w.warna_id = p.warna_id
		LEFT JOIN M_PRODUK_SIZE sz ON sz.size_id = p.size_id
		LEFT JOIN M_PRODUK_JENIS j ON j.jenis_id = p.jenis_id
		LEFT JOIN M_APLIKASI ap ON ap.aps_id = p.aps_id
		LEFT JOIN M_PRODUK_GENDER g ON g.gender_id = p.gender_id
		LEFT JOIN M_PRODUK_MODEL m ON m.model_id = p.model_id
		-- master supplier dikelola di Senja (kode supplier unik per brand)
		LEFT JOIN ${senja('M_SUPPLIER')} sp ON RTRIM(sp.supp_id) = COALESCE(NULLIF(RTRIM(p.supp_id), ''), RTRIM(m.supp_id)) AND RTRIM(sp.brand_id) = RTRIM(p.brand_id)
		WHERE ${brand} AND (s.produk_id IS NOT NULL OR ISNULL(k.qty, 0) <> 0)
		GROUP BY p.grup_dept, d.nama, p.dept_id, d2.nama, d2.nama_pendek, p.bahan_id, bh.nama, p.warna_id, w.nama, p.size_id, sz.nama, sz.urut, p.jenis_id, j.nama, p.aps_id, ap.nama, p.gender_id, g.nama, p.supp_id, m.supp_id, sp.nama,
		         p.model_id, m.model_id_lama, m.model_produk, m.nama, m.nama_pendek;

		-- penerimaan pertama di toko EQUALTREV (umur produk), hanya untuk model yang terjual / masih berstok di atas
		SELECT DISTINCT p.model_id INTO #mdl FROM M_PRODUK p
		WHERE p.produk_id IN (SELECT produk_id FROM #sold UNION SELECT produk_id FROM #stock WHERE qty <> 0);
		SELECT p.produk_id, p.model_id INTO #art FROM M_PRODUK p JOIN #mdl x ON x.model_id = p.model_id WHERE ${brand};
		SELECT RTRIM(a.model_id) mdl, CONVERT(char(10), MIN(g.tgl), 23) d
		FROM T_TOKO1 g JOIN T_TOKO2 l ON l.site_id = g.site_id AND l.bukti = g.bukti
		JOIN #art a ON a.produk_id = l.produk_id
		WHERE g.tipe_trans IN ('TERIMA', 'TERIMA TOKO') AND g.toko_id IN ${EQUAL_TOKO_IDS}
		GROUP BY a.model_id;`);
	const [readyRows, rows, recvRows] = r.recordsets as unknown as [{ ready: boolean }[], Record<string, any>[], { mdl: string; d: string }[]];
	const received = new Map(recvRows.map((x) => [String(x.mdl).trim(), String(x.d ?? '').trim()]));

	const keys: Record<Dimension, [string, string, string?]> = {
		kategori: ['kat', 'kat_n'],
		dept: ['dpt', 'dpt_kn'],
		deptShort: ['dnp', 'dnp_kn'],
		bahan: ['bhn', 'bhn_n'],
		warna: ['wrn', 'wrn_n'],
		size: ['sz', 'sz_n', 'sz_u'],
		jenis: ['jns', 'jns_n'],
		aplikasi: ['aps', 'aps_n'],
		gender: ['gnd', 'gnd_n'],
		supplier: ['sup', 'sup_n'],
		model: ['mdl', 'mdl_n']
	};
	const dims = {} as Record<Dimension, DimRow[]>;
	for (const dim of DIMENSIONS) {
		const [k, n, u] = keys[dim];
		const m = new Map<string, DimRow>();
		for (const x of rows) {
			const id = String(x[k] ?? '').trim() || '-';
			const row = m.get(id) ?? [id, String(x[n] ?? '-').trim() || '-', 0, 0, 0, 0, u ? Number(x[u]) || 999 : 0];
			row[2] += +x.qty_cur || 0;
			row[3] += +x.qty_prev || 0;
			row[4] += Math.round(+x.amt_cur || 0);
			row[5] += +x.stock || 0;
			m.set(id, row);
		}
		let list = [...m.values()].filter((x) => x[2] || x[3] || x[5]);
		// model: hanya yang terjual (daftar bisa ribuan), 30 terlaris
		if (dim === 'model') list = list.filter((x) => x[2] > 0).sort((a, b) => b[2] - a[2]).slice(0, 30);
		dims[dim] = list;
	}
	// pivot: nama atribut apa adanya (department & nama pendek tanpa awalan kategori, kategori jadi kolom sendiri)
	const pivotName: Record<Dimension, string> = { ...Object.fromEntries(DIMENSIONS.map((d) => [d, keys[d][1]])), dept: 'dpt_n', deptShort: 'dnp_n' } as Record<Dimension, string>;
	const names = Object.fromEntries(DIMENSIONS.map((d) => [d, [] as string[]])) as Record<Dimension, string[]>;
	const index = Object.fromEntries(DIMENSIONS.map((d) => [d, new Map<string, number>()])) as Record<Dimension, Map<string, number>>;
	const facts: number[] = [];
	for (const x of rows) {
		const sold = +x.qty_cur || 0;
		const prev = +x.qty_prev || 0;
		const stock = +x.stock || 0;
		if (!sold && !prev && !stock) continue;
		for (const d of DIMENSIONS) {
			const n = String(x[pivotName[d]] ?? '-').trim() || '-';
			let i = index[d].get(n);
			if (i == null) index[d].set(n, (i = names[d].push(n) - 1));
			facts.push(i);
		}
		facts.push(sold, prev, Math.round(+x.amt_cur || 0), stock);
	}
	const byModel = new Map<string, ModelRow>();
	for (const x of rows) {
		const id = String(x.mdl ?? '').trim();
		if (!id) continue;
		const m = byModel.get(id) ?? [id, String(x.mdl_n ?? id).trim(), String(x.kat_n ?? '-').trim(), 0, 0, 0, null, null, String(x.mdl_nama ?? '').trim(), String(x.mdl_np ?? '').trim()];
		m[3] += +x.qty_cur || 0;
		m[4] += Math.round(+x.amt_cur || 0);
		m[5] += +x.stock || 0;
		// model: terima paling awal & jual paling akhir dari semua artikelnya
		const terima = x.tgl_terima ? String(x.tgl_terima) : null;
		const jual = x.tgl_jual ? String(x.tgl_jual) : null;
		if (terima && (!m[6] || terima < m[6])) m[6] = terima;
		if (jual && (!m[7] || jual > m[7])) m[7] = jual;
		byModel.set(id, m);
	}
	const models = [...byModel.values()].filter((m) => m[3] > 0 || m[5] > 0);
	return { at: new Date().toISOString(), stockDate: to, stockReady: !!readyRows[0]?.ready, dims, pivot: { keys: [...DIMENSIONS], names, facts }, models };
}

export async function produksi(user: SessionUser, q: URLSearchParams): Promise<ProduksiData> {
	if (!user.admin && !user.menus.some((m) => m.startsWith('/toko/'))) throw new AuthError('Anda tidak punya akses ke data penjualan', 403);
	const [from, to, pfrom, pto] = ['from', 'to', 'pfrom', 'pto'].map((k) => q.get(k));
	for (const v of [from, to, pfrom, pto]) if (!isDate(v)) throw new AuthError('Rentang tanggal tidak valid');
	if (from! > to! || pfrom! > pto! || (Date.parse(to!) - Date.parse(pfrom!)) / 864e5 > MAX_SPAN_DAYS) throw new AuthError('Rentang tanggal tidak valid');
	const scope = brandScope(user);
	const key = `${from}|${to}|${pfrom}|${pto}|${scope?.slice().sort().join(',') ?? '*'}`;
	const hit = cache.get(key);
	if (hit && Date.now() - hit.at < (q.has('fresh') ? MIN_FRESH : TTL)) return hit.data;
	const entry = { at: Date.now(), data: run(from!, to!, pfrom!, pto!, scope) };
	cache.set(key, entry);
	entry.data.catch(() => cache.get(key) === entry && cache.delete(key));
	if (cache.size > 30) cache.delete(cache.keys().next().value!);
	return entry.data;
}
