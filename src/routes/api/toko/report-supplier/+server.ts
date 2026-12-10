/** GET /api/toko/report-supplier?year=2026[&store=T002] → pivot qty penjualan (halaman memakai Supplier, Kategori & Department) */
import { json } from '@sveltejs/kit';
import { handle } from '#lib/server/http.ts';
import { tokoPivotPenjualan } from '#lib/server/toko-report-penjualan.ts';
import { REPORT_SUPPLIER_PATH } from '#lib/server/toko-report-supplier.ts';

export const GET = (event) =>
	handle(async () =>
		json(await tokoPivotPenjualan(event.locals.user!, event.url.searchParams.get('year'), event.url.searchParams.get('store'), { path: REPORT_SUPPLIER_PATH, name: 'Report Supplier' }))
	);
