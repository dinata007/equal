/** GET /api/toko/report-customer?year=2026[&store=T002] → pivot penjualan per customer, kota & propinsi (data pivot Report Penjualan, izin menu Customer) */
import { json } from '@sveltejs/kit';
import { handle } from '#lib/server/http.ts';
import { REPORT_CUSTOMER_PATH, tokoPivotPenjualan } from '#lib/server/toko-report-penjualan.ts';

export const GET = (event) =>
	handle(async () =>
		json(await tokoPivotPenjualan(event.locals.user!, event.url.searchParams.get('year'), event.url.searchParams.get('store'), { path: REPORT_CUSTOMER_PATH, name: 'Report Customer' }))
	);
