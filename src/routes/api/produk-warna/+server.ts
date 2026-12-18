/** GET /api/produk-warna?brand_id=A → { warna: {kode model: kode warna 2 digit digabung} } dari artikel (daftar Master Produk per model + warna) */
import { json } from '@sveltejs/kit';
import { handle } from '#lib/server/http.ts';
import { modelWarna } from '#lib/server/produk-warna.ts';

export const GET = (event) => handle(async () => json(await modelWarna(event.locals.user!, event.url.searchParams.get('brand_id'))));
