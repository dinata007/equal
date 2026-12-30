/**
 * Barang masuk, jual & stok toko per hari dalam satu bulan, per kategori (Dashboard). Hanya baca, rumus sama dengan posisi stok
 * Dashboard (stok.ts): stok akhir hari = saldo S_AWAL_TOKO awal bulan + TERIMA − RETUR − JUAL + RETUR JUAL ± KOREKSI s.d. hari itu.
 * Masuk = qty nota TERIMA toko; Jual = qty nota JUAL jenis bayar TRANSFER / UTANG (HUTANG); Booking = nota JUAL lainnya (kosong / BOOKING / CASH),
 * tanpa nota batal. Stok tetap dikurangi semua nota JUAL (termasuk booking).
 * Input booking = qty semua nota JUAL (apa pun jenis bayarnya sekarang) menurut T_TOKO2.tgl = tanggal barang pertama diinput; T_TOKO1.tgl bergeser saat
 * nota dibayar. Terpisah dari Booking & tidak mempengaruhi stok. Nilai = qty × M_PRODUK.hjual (= harga beli di Equal).
 * Toko EQUALTREV, produk dalam cakupan brand pengguna. Bulan berjalan: s.d. hari ini. Stok kumulatif dihitung di halaman.
 */
import type { SessionUser } from '#lib/domain/types.ts';
import { AuthError } from './auth/users.ts';
import { request, sql } from './db.ts';
import { EQUAL_TOKO_IDS } from './equal.ts';
import { brandScope, brandWhere } from './master/service.ts';

export interface StokBulananData {
	year: number;
	month: number;
	/** jumlah hari yang ada datanya (bulan berjalan: s.d. hari ini) */
	days: number;
	/** hari ini bila bulan terpilih = bulan berjalan, null bila bulan sudah lewat */
	asOf: string | null;
	/** false bila saldo awal bulan (S_AWAL_TOKO) belum ada → stok dihitung dari 0 */
	ready: boolean;
	/** nama kategori (M_PRODUK_DEPT), urut stok + penjualan terbesar */
	cats: string[];
	/**
	 * deret datar [indeks kategori, tanggal (0 = saldo awal bulan, 1–31 = mutasi hari itu), masuk qty, masuk nilai, jual qty, jual nilai,
	 * perubahan stok qty, perubahan stok nilai, booking qty, booking nilai, input booking qty, input booking nilai, …] (12 angka per baris; hanya baris yang ada isinya)
	 */
	rows: number[];
	/** jumlah angka per baris `rows` */
	stride: number;
}

const TTL = 5 * 60_000;
const MIN_FRESH = 15_000;
const cache = new Map<string, { at: number; data: Promise<StokBulananData> }>();
const pad = (n: number) => String(n).padStart(2, '0');

async function run(y: number, m: number, scope: string[] | null): Promise<StokBulananData> {
	const now = new Date();
	const current = y === now.getFullYear() && m === now.getMonth() + 1;
	const asOf = current ? `${y}-${pad(m)}-${pad(now.getDate())}` : null;
	const lastDay = current ? now.getDate() : new Date(Date.UTC(y, m, 0)).getUTCDate();
	const req = await request();
	req.input('from', sql.Date, `${y}-${pad(m)}-01`);
	req.input('to', sql.Date, new Date(Date.UTC(y, m - 1, lastDay + 1)).toISOString().slice(0, 10));
	const brand = brandWhere(req, 'p.brand_id', false, scope);
	const r = await req.query(`
		SET NOCOUNT ON;
		-- saldo awal bulan per artikel
		SELECT a.produk_id, SUM(a.qty) qty INTO #aw
		FROM S_AWAL_TOKO a
		WHERE CAST(a.periode AS date) = @from AND a.toko_id IN ${EQUAL_TOKO_IDS}
		GROUP BY a.produk_id;

		-- mutasi per hari per artikel
		SELECT DAY(g.tgl) d, l.produk_id,
		       SUM(CASE WHEN g.tipe_trans IN ('TERIMA', 'TERIMA TOKO') THEN l.qty ELSE 0 END) masuk,
		       SUM(CASE WHEN g.tipe_trans IN ('JUAL', 'KIRIM MP') AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL' AND UPPER(LTRIM(RTRIM(ISNULL(g.tipe_bayar, '')))) IN ('TRANSFER', 'UTANG', 'HUTANG') THEN l.qty ELSE 0 END) jual,
		       SUM(CASE WHEN g.tipe_trans IN ('JUAL', 'KIRIM MP') AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL' AND UPPER(LTRIM(RTRIM(ISNULL(g.tipe_bayar, '')))) NOT IN ('TRANSFER', 'UTANG', 'HUTANG') THEN l.qty ELSE 0 END) booking,
		       SUM(CASE
		            WHEN g.tipe_trans IN ('TERIMA', 'TERIMA TOKO') THEN l.qty
		            WHEN g.tipe_trans IN ('RETUR', 'RETUR TOKO') THEN -l.qty
		            WHEN g.tipe_trans IN ('JUAL', 'KIRIM MP') AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL' THEN -l.qty
		            WHEN g.tipe_trans IN ('RETUR JUAL', 'RETUR MP') AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL' THEN l.qty
		            WHEN g.tipe_trans = 'KOREKSI PLUS' THEN l.qty
		            WHEN g.tipe_trans = 'KOREKSI MIN' THEN -l.qty
		            ELSE 0
		       END) net
		INTO #mv
		FROM T_TOKO1 g
		JOIN T_TOKO2 l ON l.site_id = g.site_id AND l.bukti = g.bukti
		WHERE g.tgl >= @from AND g.tgl < @to
		  AND g.toko_id IN ${EQUAL_TOKO_IDS}
		  AND g.tipe_trans IN ('TERIMA', 'TERIMA TOKO', 'RETUR', 'RETUR TOKO', 'JUAL', 'KIRIM MP', 'RETUR JUAL', 'RETUR MP', 'KOREKSI PLUS', 'KOREKSI MIN') AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL'
		GROUP BY DAY(g.tgl), l.produk_id;

		-- input booking per hari per artikel, menurut tanggal input barang (T_TOKO2.tgl)
		SELECT DAY(l.tgl) d, l.produk_id, SUM(l.qty) qty INTO #ib
		FROM T_TOKO1 g
		JOIN T_TOKO2 l ON l.site_id = g.site_id AND l.bukti = g.bukti
		WHERE l.tgl >= @from AND l.tgl < @to
		  AND g.toko_id IN ${EQUAL_TOKO_IDS}
		  AND g.tipe_trans IN ('JUAL', 'KIRIM MP') AND UPPER(ISNULL(g.tipe_bayar, '')) <> 'BATAL'
		GROUP BY DAY(l.tgl), l.produk_id;

		-- per kategori & hari; d = 0: saldo awal bulan
		SELECT RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-')) kat, x.d,
		       SUM(x.masuk) masuk_q, SUM(x.masuk * ISNULL(p.hjual, 0)) masuk_n,
		       SUM(x.jual) jual_q, SUM(x.jual * ISNULL(p.hjual, 0)) jual_n,
		       SUM(x.net) net_q, SUM(x.net * ISNULL(p.hjual, 0)) net_n,
		       SUM(x.booking) booking_q, SUM(x.booking * ISNULL(p.hjual, 0)) booking_n,
		       SUM(x.input) input_q, SUM(x.input * ISNULL(p.hjual, 0)) input_n
		FROM (
			SELECT d, produk_id, masuk, jual, net, booking, 0 input FROM #mv
			UNION ALL
			SELECT 0, produk_id, 0, 0, qty, 0, 0 FROM #aw
			UNION ALL
			SELECT d, produk_id, 0, 0, 0, 0, qty FROM #ib
		) x
		JOIN M_PRODUK p ON p.produk_id = x.produk_id
		LEFT JOIN M_PRODUK_DEPT k ON k.grup_dept = p.grup_dept
		WHERE ${brand}
		GROUP BY RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-')), x.d
		-- nilai ikut dicek: qty bersih 0 bisa bernilai ≠ 0 (artikel masuk & keluar beda harga)
		HAVING SUM(x.masuk) <> 0 OR SUM(x.jual) <> 0 OR SUM(x.booking) <> 0 OR SUM(x.input) <> 0 OR SUM(x.net) <> 0 OR SUM(x.net * ISNULL(p.hjual, 0)) <> 0;
		SELECT CASE WHEN EXISTS (SELECT 1 FROM #aw) THEN 1 ELSE 0 END ready;
		DROP TABLE #mv; DROP TABLE #aw; DROP TABLE #ib;`);
	const [recs, readyRows] = r.recordsets as unknown as [Record<string, any>[], { ready: number }[]];
	// urutan kategori: stok awal + jual terbesar dulu
	const weight = new Map<string, number>();
	for (const x of recs) {
		const k = String(x.kat ?? '-').trim() || '-';
		weight.set(k, (weight.get(k) ?? 0) + Math.abs(+x.net_q || 0) * (Number(x.d) === 0 ? 1 : 0) + Math.abs(+x.jual_q || 0) + Math.abs(+x.booking_q || 0));
	}
	const cats = [...weight.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
	const index = new Map(cats.map((k, i) => [k, i]));
	const rows: number[] = [];
	for (const x of recs) {
		const d = Number(x.d);
		if (d > lastDay) continue;
		rows.push(index.get(String(x.kat ?? '-').trim() || '-')!, d, +x.masuk_q || 0, Math.round(+x.masuk_n || 0), +x.jual_q || 0, Math.round(+x.jual_n || 0), +x.net_q || 0, Math.round(+x.net_n || 0), +x.booking_q || 0, Math.round(+x.booking_n || 0), +x.input_q || 0, Math.round(+x.input_n || 0));
	}
	return { year: y, month: m, days: lastDay, asOf, ready: Number(readyRows[0]?.ready) === 1, cats, rows, stride: 12 };
}

export async function stokBulanan(user: SessionUser, year: unknown, month: unknown, fresh: boolean): Promise<StokBulananData> {
	if (!user.admin && !user.menus.some((m) => m.startsWith('/inventory/'))) throw new AuthError('Anda tidak punya akses ke data stok', 403);
	const y = Number(year);
	const m = Number(month);
	const now = new Date();
	if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12 || y < 2000 || y * 12 + m > now.getFullYear() * 12 + now.getMonth() + 1) throw new AuthError('Bulan tidak valid');
	const scope = brandScope(user);
	const key = `${y}-${m}|${scope?.slice().sort().join(',') ?? '*'}`;
	const hit = cache.get(key);
	if (hit && Date.now() - hit.at < (fresh ? MIN_FRESH : TTL)) return hit.data;
	const entry = { at: Date.now(), data: run(y, m, scope) };
	cache.set(key, entry);
	entry.data.catch(() => cache.get(key) === entry && cache.delete(key));
	if (cache.size > 40) cache.delete(cache.keys().next().value!);
	return entry.data;
}
