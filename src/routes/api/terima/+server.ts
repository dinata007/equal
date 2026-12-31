/** GET /api/terima?from=yyyy-mm-dd&to=yyyy-mm-dd[&fresh=1] → barang diterima toko per hari & kategori (hanya baca; hak menu & brand dicek di server) */
import { json } from '@sveltejs/kit';
import { terimaToko } from '#lib/server/terima.ts';
import { handle } from '#lib/server/http.ts';

export const GET = (event) => handle(async () => {
	const q = event.url.searchParams;
	return json(await terimaToko(event.locals.user!, q.get('from'), q.get('to'), q.has('fresh')));
});
