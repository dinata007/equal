/**
 * Report Penjualan (Toko), per tahun Januari–Desember: pivot qty, nilai (Rp) & laba kotor penjualan per atribut produk & customer.
 */
import type { SessionUser } from '#lib/domain/types.ts';
import { request, sql } from './db.ts';
import { EQUAL_TOKO_IDS } from './equal.ts';
import { brandScope, brandWhere } from './master/service.ts';
import { senja } from './senja.ts';
import { SALES_YEARS_SQL, tokoReportParams } from './toko-report-supplier.ts';

export const REPORT_PENJUALAN_PATH = '/toko/report/penjualan';
export const REPORT_CUSTOMER_PATH = '/toko/report/customer';

/**
 * Pivot dalam bentuk ringkas (puluhan ribu baris setahun → kirim indeks, bukan teks berulang):
 * designs[i] = [kategori, department, nama design, supplier] (+ bahan, warna, size, nama pendek department bila `detail`, dipakai Report Customer), customers[i] = nama customer, spgs[i] = SPG/sales customer itu
 * (M_CUSTOMER.nik → M_PEGAWAI.nama; 'Tanpa sales' bila kosong), kotas[i] / provs[i] = kota / propinsi customer itu,
 * facts = deret datar [indeks design, indeks customer, bulan 1–12, qty, nilai jual Rp, nilai terima Rp, …] (FACT_SIZE = 6 angka per baris);
 * nilai jual = qty × harga − diskon per baris (sama dengan penjualan di Dashboard);
 * nilai terima = qty × harga terima toko (T_TOKO2.harga_beli di baris JUAL = harga di nota TERIMA toko = M_PRODUK.hjual)
 */
/** jumlah angka per baris di PivotReport.facts */
export const FACT_SIZE = 6;

export interface PivotReport {
	year: number;
	/** tahun yang punya data penjualan, terbaru dulu */
	years: number[];
	designs: [string, string, string, string, string?, string?, string?, string?][];
	customers: string[];
	/** SPG/sales per customer (indeks sama dengan customers) */
	spgs: string[];
	/** kota & propinsi per customer (indeks sama dengan customers) */
	kotas: string[];
	provs: string[];
	/** tanggal pembelian pertama customer (YYYY-MM-DD, sepanjang waktu s.d. akhir tahun, toko sama) — untuk customer baru per bulan */
	firstBuys: (string | null)[];
	facts: number[];
	/** tanggal hari ini bila `year` = tahun berjalan (data tahun ini s.d. tanggal ini); null untuk tahun yang sudah lewat */
	asOf: string | null;
	/** pembanding tahun lalu setahun penuh, cakupan toko & brand sama: [kategori, bulan 1–12, qty, nilai jual] */
	prev: { year: number; rows: [string, number, number, number][] };
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * qty & nilai penjualan setahun per kategori, department, nama design, supplier & customer, dipecah per bulan.
 * `access` = menu yang memberi hak lihat (Report Penjualan, atau Report Supplier untuk pivot Supplier & Department).
 */
export async function tokoPivotPenjualan(
	user: SessionUser,
	year: unknown,
	selectedStore: unknown,
	access: { path: string; name: string } = { path: REPORT_PENJUALAN_PATH, name: 'Report Penjualan' },
	/** detail = design juga dipecah per bahan, warna & size (pivot Report Customer); data lebih banyak */
	{ detail = false }: { detail?: boolean } = {}
): Promise<PivotReport> {
	const { y, store } = tokoReportParams(user, access.path, access.name, year, selectedStore);
	const req = await request();
	req.input('from', sql.Date, `${y}-01-01`);
	req.input('to', sql.Date, `${y + 1}-01-01`);
	req.input('store', sql.VarChar(5), store);
	const now = new Date();
	const asOf = y === now.getFullYear() ? `${y}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` : null;
	req.input('pfrom', sql.Date, `${y - 1}-01-01`);
	const brand = brandWhere(req, 'p.brand_id', false, brandScope(user));
	/** kolom tambahan design unik bila detail */
	const dCols = detail ? ', bahan, warna, size, dnp' : '';
	const detailSelect = detail
		? `,
		       LTRIM(RTRIM(COALESCE(bh.nama, NULLIF(RTRIM(p.bahan_id), ''), '-'))) AS bahan,
		       LTRIM(RTRIM(COALESCE(w.nama, NULLIF(RTRIM(p.warna_id), ''), '-'))) AS warna,
		       LTRIM(RTRIM(COALESCE(sz.nama, NULLIF(RTRIM(p.size_id), ''), '-'))) AS size,
		       COALESCE(NULLIF(LTRIM(RTRIM(d.nama_pendek)), ''), '-') AS dnp`
		: '';
	const detailJoin = detail
		? `LEFT JOIN dbo.M_PRODUK_BAHAN bh ON bh.bahan_id = p.bahan_id
		LEFT JOIN dbo.M_PRODUK_WARNA w ON w.warna_id = p.warna_id
		LEFT JOIN dbo.M_PRODUK_SIZE sz ON sz.size_id = p.size_id`
		: '';
	// tahap: baris jual dirangkum dulu (#l), nama atribut dicari sekali per produk (#p), design unik (#d) & customer (#c)
	// nota tahun lalu s.d. tahun ini disaring sekali ke #n (filter toko berupa subquery LIKE membuat join langsung lebih lambat)
	const result = await req.query(`
		SET NOCOUNT ON;
		SELECT a.site_id, a.bukti, a.tgl, a.cust_id INTO #n FROM dbo.T_TOKO1 a
		WHERE a.tgl >= @pfrom AND a.tgl < @to
		  AND a.tipe_trans IN ('JUAL', 'KIRIM MP')
		  AND UPPER(ISNULL(a.tipe_bayar, '')) <> 'BATAL'
		  AND (@store = '' OR RTRIM(a.toko_id) = @store)
		  AND a.toko_id IN ${EQUAL_TOKO_IDS};

		SELECT a.site_id, ISNULL(a.cust_id, '') AS cust_id, MONTH(a.tgl) AS m, l.produk_id, SUM(ISNULL(l.qty, 0)) AS qty,
		       SUM((ISNULL(l.qty, 0) * ISNULL(l.harga, 0)) - ISNULL(l.disc_rp, 0)) AS amt,
		       SUM(ISNULL(l.qty, 0) * ISNULL(l.harga_beli, 0)) AS cost
		INTO #l
		FROM #n a
		JOIN dbo.T_TOKO2 l ON l.site_id = a.site_id AND l.bukti = a.bukti
		WHERE a.tgl >= @from
		GROUP BY a.site_id, ISNULL(a.cust_id, ''), MONTH(a.tgl), l.produk_id
		HAVING SUM(ISNULL(l.qty, 0)) <> 0 OR SUM((ISNULL(l.qty, 0) * ISNULL(l.harga, 0)) - ISNULL(l.disc_rp, 0)) <> 0;

		SELECT RTRIM(supp_id) AS supp_id, RTRIM(brand_id) AS brand_id, nama INTO #sp FROM ${senja('M_SUPPLIER')};

		SELECT p.produk_id,
		       -- kategori = grup department (M_PRODUK_DEPT), department = M_PRODUK_DEPT2
		       RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-')) AS kat,
		       RTRIM(COALESCE(d.nama, NULLIF(RTRIM(p.dept_id), ''), '-')) AS dept,
		       RTRIM(COALESCE(NULLIF(RTRIM(md.model_id_lama), ''), NULLIF(RTRIM(md.model_produk), ''), md.nama, p.model_id, '-')) AS design,
		       -- supplier: kode di artikel (umumnya kosong) atau di model; master supplier dikelola di Senja (unik per brand)
		       RTRIM(COALESCE(sp.nama, NULLIF(RTRIM(p.supp_id), ''), NULLIF(RTRIM(md.supp_id), ''), 'Tanpa supplier')) AS supplier${detailSelect}
		INTO #p
		FROM (SELECT DISTINCT produk_id FROM #l) u
		JOIN dbo.M_PRODUK p ON p.produk_id = u.produk_id
		LEFT JOIN dbo.M_PRODUK_DEPT k ON k.grup_dept = p.grup_dept
		LEFT JOIN dbo.M_PRODUK_DEPT2 d ON d.grup_dept = p.grup_dept AND d.dept_id = p.dept_id
		LEFT JOIN dbo.M_PRODUK_MODEL md ON md.model_id = p.model_id
		LEFT JOIN #sp sp ON sp.supp_id = COALESCE(NULLIF(RTRIM(p.supp_id), ''), RTRIM(md.supp_id)) AND sp.brand_id = RTRIM(p.brand_id)
		${detailJoin}
		WHERE ${brand};

		SELECT ROW_NUMBER() OVER (ORDER BY kat, dept, design, supplier${dCols}) - 1 AS di, kat, dept, design, supplier${dCols}
		INTO #d
		FROM (SELECT DISTINCT kat, dept, design, supplier${dCols} FROM #p) x;

		-- pembelian pertama per customer (sepanjang waktu s.d. akhir tahun, toko sama) → customer baru per bulan
		SELECT a.site_id, ISNULL(a.cust_id, '') AS cust_id, MIN(a.tgl) AS first_buy INTO #f
		FROM dbo.T_TOKO1 a
		WHERE a.tgl < @to
		  AND a.tipe_trans IN ('JUAL', 'KIRIM MP')
		  AND UPPER(ISNULL(a.tipe_bayar, '')) <> 'BATAL'
		  AND (@store = '' OR RTRIM(a.toko_id) = @store)
		  AND a.toko_id IN ${EQUAL_TOKO_IDS}
		GROUP BY a.site_id, ISNULL(a.cust_id, '');

		SELECT ROW_NUMBER() OVER (ORDER BY u.site_id, u.cust_id) - 1 AS ci, u.site_id, u.cust_id,
		       CONVERT(char(10), f.first_buy, 23) AS first_buy,
		       COALESCE(NULLIF(RTRIM(t.nama), ''), NULLIF(RTRIM(c.nama), ''), NULLIF(RTRIM(u.cust_id), ''), '(tanpa customer)') AS name,
		       -- SPG/sales = pegawai yang NIK-nya tercatat di master customer
		       COALESCE(NULLIF(RTRIM(g.nama), ''), NULLIF(RTRIM(c.nik), ''), 'Tanpa sales') AS spg,
		       -- kota & propinsi (M_CUSTOMER.wilayah); customer berupa toko: kota dari M_TOKO
		       COALESCE(NULLIF(RTRIM(t.kota), ''), NULLIF(RTRIM(c.kota), ''), 'Tanpa kota') AS kota,
		       COALESCE(NULLIF(RTRIM(c.wilayah), ''), 'Tanpa propinsi') AS prov
		INTO #c
		FROM (SELECT DISTINCT site_id, cust_id FROM #l) u
		LEFT JOIN #f f ON f.site_id = u.site_id AND f.cust_id = u.cust_id
		OUTER APPLY (SELECT TOP (1) nama, kota FROM dbo.M_TOKO WHERE site_id = u.site_id AND toko_id = u.cust_id) t
		OUTER APPLY (SELECT TOP (1) nama, nik, kota, wilayah FROM dbo.M_CUSTOMER WHERE site_id = u.site_id AND cust_id = u.cust_id) c
		OUTER APPLY (SELECT TOP (1) nama FROM dbo.M_PEGAWAI WHERE NULLIF(RTRIM(c.nik), '') IS NOT NULL AND RTRIM(nik) = RTRIM(c.nik)) g;

		-- hasil dikemas jadi teks (field dipisah CHAR(31), baris CHAR(30)) agar ringan dikirim;
		-- compat level 100 belum mendukung WITHIN GROUP → urutan bebas, indeks ikut dikirim
		SELECT
			(SELECT STRING_AGG(CAST(CONCAT(di, CHAR(31), kat, CHAR(31), dept, CHAR(31), design, CHAR(31), supplier${detail ? ', CHAR(31), bahan, CHAR(31), warna, CHAR(31), size, CHAR(31), dnp' : ''}) AS nvarchar(max)), CHAR(30)) FROM #d) AS designs,
			(SELECT STRING_AGG(CAST(CONCAT(ci, CHAR(31), name, CHAR(31), spg, CHAR(31), kota, CHAR(31), prov, CHAR(31), first_buy) AS nvarchar(max)), CHAR(30)) FROM #c) AS customers,
			-- produk di luar cakupan brand tidak ada di #p → tidak ikut
			(SELECT STRING_AGG(CAST(CONCAT(di, ',', ci, ',', m, ',', CAST(qty AS int), ',', CAST(ROUND(amt, 0) AS bigint), ',', CAST(ROUND(cost, 0) AS bigint)) AS varchar(max)), ',') FROM (
				SELECT d.di, c.ci, l.m, SUM(l.qty) AS qty, SUM(l.amt) AS amt, SUM(l.cost) AS cost
				FROM #l l
				JOIN #p p ON p.produk_id = l.produk_id
				JOIN #d d ON d.kat = p.kat AND d.dept = p.dept AND d.design = p.design AND d.supplier = p.supplier${detail ? ' AND d.bahan = p.bahan AND d.warna = p.warna AND d.size = p.size AND d.dnp = p.dnp' : ''}
				JOIN #c c ON c.site_id = l.site_id AND c.cust_id = l.cust_id
				GROUP BY d.di, c.ci, l.m
				HAVING SUM(l.qty) <> 0 OR SUM(l.amt) <> 0
			) x) AS facts;
		DROP TABLE #l; DROP TABLE #sp; DROP TABLE #p; DROP TABLE #d; DROP TABLE #c; DROP TABLE #f;

		-- pembanding tahun lalu per kategori & bulan, setahun penuh: aturan nota, toko, brand & nama kategori sama dengan di atas
		SELECT RTRIM(COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-')) AS kat, MONTH(a.tgl) AS m,
		       SUM(ISNULL(l.qty, 0)) AS qty, SUM((ISNULL(l.qty, 0) * ISNULL(l.harga, 0)) - ISNULL(l.disc_rp, 0)) AS amt
		FROM #n a
		JOIN dbo.T_TOKO2 l ON l.site_id = a.site_id AND l.bukti = a.bukti
		JOIN dbo.M_PRODUK p ON p.produk_id = l.produk_id
		LEFT JOIN dbo.M_PRODUK_DEPT k ON k.grup_dept = p.grup_dept
		WHERE a.tgl < @from
		  AND ${brand}
		GROUP BY COALESCE(k.nama, NULLIF(RTRIM(p.grup_dept), ''), '-'), MONTH(a.tgl);
		DROP TABLE #n;

		${SALES_YEARS_SQL};`);
	const [packedRows, prevRows, yearRows] = result.recordsets as unknown as [Record<string, string | null>[], Record<string, any>[], Record<string, any>[]];
	const packed = packedRows[0] ?? {};
	const records = (v: string | null | undefined) => (v ? v.split('\x1e').map((r) => r.split('\x1f')) : []);
	const text = (v: unknown) => String(v ?? '').trim() || '-';

	// di = 0…n-1 (ROW_NUMBER) → posisi array = indeks design
	const designs: PivotReport['designs'] = [];
	for (const f of records(packed.designs)) designs[Number(f[0])] = detail ? [text(f[1]), text(f[2]), text(f[3]), text(f[4]), text(f[5]), text(f[6]), text(f[7]), text(f[8])] : [text(f[1]), text(f[2]), text(f[3]), text(f[4])];
	// nama customer yang sama (mis. beda site) dengan SPG, kota & propinsi sama digabung jadi satu
	const customers: string[] = [];
	const spgs: string[] = [];
	const kotas: string[] = [];
	const provs: string[] = [];
	const firstBuys: (string | null)[] = [];
	const nameIndex = new Map<string, number>();
	const customerIndex: number[] = [];
	for (const [ci, rawName, rawSpg, rawKota, rawProv, rawFirst] of records(packed.customers)) {
		const name = text(rawName);
		const spg = String(rawSpg ?? '').trim() || 'Tanpa sales';
		const kota = String(rawKota ?? '').trim() || 'Tanpa kota';
		const prov = String(rawProv ?? '').trim() || 'Tanpa propinsi';
		const key = `${name}|${spg}|${kota}|${prov}`;
		let i = nameIndex.get(key);
		if (i === undefined) {
			nameIndex.set(key, (i = customers.push(name) - 1));
			spgs.push(spg);
			kotas.push(kota);
			provs.push(prov);
			firstBuys.push(null);
		}
		// customer gabungan: pembelian pertama paling awal
		const first = /^\d{4}-\d{2}-\d{2}/.test(rawFirst ?? '') ? rawFirst!.slice(0, 10) : null;
		if (first && (!firstBuys[i] || first < firstBuys[i]!)) firstBuys[i] = first;
		customerIndex[Number(ci)] = i;
	}
	const facts = packed.facts ? packed.facts.split(',').map(Number) : [];
	for (let i = 1; i < facts.length; i += FACT_SIZE) facts[i] = customerIndex[facts[i]];
	const years = (yearRows ?? []).map((r) => Number(r.y)).filter(Number.isInteger);
	const prev: PivotReport['prev'] = {
		year: y - 1,
		rows: (prevRows ?? []).map((r) => [text(r.kat), Number(r.m), Math.round(+r.qty || 0), Math.round(+r.amt || 0)] as [string, number, number, number]).filter((r) => r[1] >= 1 && r[1] <= 12)
	};
	return { year: y, years, designs, customers, spgs, kotas, provs, firstBuys, facts, asOf, prev };
}
