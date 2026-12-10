/**
 * GET /api/toko/report-supplier?year=2026[&store=T002]            → jumlah customer per bulan
 * GET /api/toko/report-supplier?mode=pivot&year=2026[&store=T002] → pivot qty penjualan (halaman memakai Supplier, Kategori & Department)
 */
import { json } from '@sveltejs/kit';
import { handle } from '#lib/server/http.ts';
import { tokoPivotPenjualan } from '#lib/server/toko-report-penjualan.ts';
import { REPORT_SUPPLIER_PATH, tokoCustomerPerBulan } from '#lib/server/toko-report-supplier.ts';

export const GET = (event) =>
	handle(async () => {
		const q = event.url.searchParams;
		const user = event.locals.user!;
		if (q.get('mode') === 'pivot') return json(await tokoPivotPenjualan(user, q.get('year'), q.get('store'), { path: REPORT_SUPPLIER_PATH, name: 'Report Supplier' }));
		return json(await tokoCustomerPerBulan(user, q.get('year'), q.get('store')));
	});
