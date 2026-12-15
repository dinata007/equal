/** GET /api/stok-bulanan?year=2026&month=12[&fresh=1] → barang masuk, jual & stok toko per hari dalam satu bulan (Dashboard; hak menu & brand dicek di server) */
import { json } from '@sveltejs/kit';
import { stokBulanan } from '#lib/server/stok-bulanan.ts';
import { handle } from '#lib/server/http.ts';

export const GET = (event) =>
	handle(async () => {
		const q = event.url.searchParams;
		return json(await stokBulanan(event.locals.user!, q.get('year'), q.get('month'), q.has('fresh')));
	});
