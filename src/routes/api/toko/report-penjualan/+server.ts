/**
 * GET /api/toko/report-penjualan?year=2026[&store=T002]                 → pivot penjualan per atribut produk, customer & SPG
 * GET /api/toko/report-penjualan?mode=pembayaran&year=2026[&store=T002] → pembayaran customer per hari (dirangkum per hari / bulan di halaman)
 * GET /api/toko/report-penjualan?mode=fastmoving&year=2026[&store=T002] → qty per design per setengah bulan (kartu menampilkan satu bulan)
 * GET /api/toko/report-penjualan?mode=lebaran&year=2026&from=2025-11-21&to=2026-03-20&pfrom=2024-12-01&pto=2025-03-30[&store=T002] → periode menjelang Idul Fitri, tahun ini vs tahun lalu
 * GET /api/toko/report-penjualan?mode=terima-jual&from1=2025-01&from2=2026-01[&store=T002] → penerimaan barang & penjualan per bulan, dua periode 5 bulan
 */
import { json } from '@sveltejs/kit';
import { handle } from '#lib/server/http.ts';
import { tokoFastMoving } from '#lib/server/toko-report-fastmoving.ts';
import { tokoLebaran } from '#lib/server/toko-report-lebaran.ts';
import { tokoPembayaran } from '#lib/server/toko-report-pembayaran.ts';
import { tokoPivotPenjualan } from '#lib/server/toko-report-penjualan.ts';
import { tokoTerimaJualPeriode } from '#lib/server/toko-report-terima-jual.ts';

export const GET = (event) =>
	handle(async () => {
		const q = event.url.searchParams;
		const user = event.locals.user!;
		const mode = q.get('mode');
		if (mode === 'pembayaran') return json(await tokoPembayaran(user, q.get('year'), q.get('store')));
		if (mode === 'fastmoving') return json(await tokoFastMoving(user, q.get('year'), q.get('store')));
		if (mode === 'lebaran') return json(await tokoLebaran(user, q.get('year'), q.get('store'), q.get('from'), q.get('to'), q.get('pfrom'), q.get('pto')));
		if (mode === 'terima-jual') return json(await tokoTerimaJualPeriode(user, q.get('from1'), q.get('from2'), q.get('store')));
		return json(await tokoPivotPenjualan(user, q.get('year'), q.get('store')));
	});
