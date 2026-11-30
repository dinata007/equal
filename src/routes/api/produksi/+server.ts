/** GET /api/produksi?from&to&pfrom&pto[&fresh=1] → analisa persiapan produksi Dashboard (hanya baca; hak menu & brand dicek di server) */
import { json } from '@sveltejs/kit';
import { handle } from '#lib/server/http.ts';
import { produksi } from '#lib/server/produksi.ts';

export const GET = (event) => handle(async () => json(await produksi(event.locals.user!, event.url.searchParams)));
