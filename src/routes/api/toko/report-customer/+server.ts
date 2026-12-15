/**
 * GET /api/toko/report-customer?year=2026[&store=T002]                 → pivot penjualan per customer, kota, propinsi, kategori, department, bahan, warna & size (data pivot Report Penjualan + detail)
 * GET /api/toko/report-customer?mode=jumlah&year=2026[&store=T002]     → jumlah customer per bulan & setahun (kartu ringkasan)
 * Keduanya dengan izin menu Customer.
 */
import { json } from '@sveltejs/kit';
import { handle } from '#lib/server/http.ts';
import { REPORT_CUSTOMER_PATH, tokoPivotPenjualan } from '#lib/server/toko-report-penjualan.ts';
import { tokoCustomerPerBulan } from '#lib/server/toko-report-supplier.ts';

const ACCESS = { path: REPORT_CUSTOMER_PATH, name: 'Report Customer' };

export const GET = (event) =>
	handle(async () => {
		const q = event.url.searchParams;
		const user = event.locals.user!;
		if (q.get('mode') === 'jumlah') return json(await tokoCustomerPerBulan(user, q.get('year'), q.get('store'), ACCESS));
		return json(await tokoPivotPenjualan(user, q.get('year'), q.get('store'), ACCESS, { detail: true }));
	});
