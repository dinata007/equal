/**
 * GET /api/toko/report-penjualan?year=2026[&store=T002]                 → pivot penjualan per atribut produk, customer & SPG
 * GET /api/toko/report-penjualan?mode=pembayaran&year=2026[&store=T002] → pembayaran customer per hari (dirangkum per hari / bulan di halaman)
 * GET /api/toko/report-penjualan?mode=fastmoving&year=2026[&store=T002] → qty per design per periode 2 minggu
 */
import { json } from '@sveltejs/kit';
import { handle } from '#lib/server/http.ts';
import { tokoFastMoving } from '#lib/server/toko-report-fastmoving.ts';
import { tokoPembayaran } from '#lib/server/toko-report-pembayaran.ts';
import { tokoPivotPenjualan } from '#lib/server/toko-report-penjualan.ts';

export const GET = (event) =>
	handle(async () => {
		const q = event.url.searchParams;
		const user = event.locals.user!;
		const mode = q.get('mode');
		if (mode === 'pembayaran') return json(await tokoPembayaran(user, q.get('year'), q.get('store')));
		if (mode === 'fastmoving') return json(await tokoFastMoving(user, q.get('year'), q.get('store')));
		return json(await tokoPivotPenjualan(user, q.get('year'), q.get('store')));
	});
