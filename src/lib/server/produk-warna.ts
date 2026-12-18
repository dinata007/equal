/**
 * Pasangan model × warna dari artikel (M_PRODUK) untuk daftar Master Produk: satu baris per kode model + 2 digit kode warna.
 * Kode artikel = kode model + kode warna (2) + size; warna diambil dari kolom warna_id artikel.
 */
import type { SessionUser } from '#lib/domain/types.ts';
import { AuthError } from './auth/users.ts';
import { request, sql } from './db.ts';
import { brandScope, brandWhere } from './master/service.ts';

const PRODUK_MENU = '/inventory/master/produk';

/** kode model → kode warna artikelnya digabung (2 digit per warna, mis. "AABAWW" = AA, BA, WW) — ringkas untuk dikirim */
export async function modelWarna(user: SessionUser, brand: unknown): Promise<{ warna: Record<string, string> }> {
	if (!user.admin && !user.menus.includes(PRODUK_MENU)) throw new AuthError('Anda tidak punya akses ke menu ini', 403);
	const b = String(brand ?? '').trim();
	if (!b || b.length > 10) throw new AuthError('Brand tidak valid');
	const req = await request();
	req.input('brand', sql.VarChar(10), b);
	const scope = brandWhere(req, 'p.brand_id', false, brandScope(user));
	const r = await req.query(`
		SELECT DISTINCT RTRIM(p.model_id) model_id, RTRIM(p.warna_id) warna_id
		FROM dbo.M_PRODUK p
		WHERE RTRIM(p.brand_id) = @brand AND ${scope}
		  AND NULLIF(RTRIM(p.model_id), '') IS NOT NULL AND NULLIF(RTRIM(p.warna_id), '') IS NOT NULL
		ORDER BY 1, 2`);
	const warna: Record<string, string> = {};
	for (const x of r.recordset as { model_id: string; warna_id: string }[]) if (x.warna_id.length === 2) warna[x.model_id] = (warna[x.model_id] ?? '') + x.warna_id;
	return { warna };
}
