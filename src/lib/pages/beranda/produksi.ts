/**
 * Data analisa persiapan produksi Dashboard (/api/produksi): penjualan & stok per atribut produk.
 * Disimpan selama aplikasi terbuka per rentang; tombol Refresh dashboard memuat ulang.
 */
import type { ProduksiData } from '#lib/server/produksi.ts';
import { api } from '#lib/util/api.ts';

const cache = new Map<string, Promise<ProduksiData>>();

export function loadProduksi(from: string, to: string, pfrom: string, pto: string, fresh = false): Promise<ProduksiData> {
	const key = `${from}|${to}|${pfrom}|${pto}`;
	const hit = cache.get(key);
	if (hit && !fresh) return hit;
	const p = api<ProduksiData>(`/api/produksi?from=${from}&to=${to}&pfrom=${pfrom}&pto=${pto}${fresh ? '&fresh=1' : ''}`);
	cache.set(key, p);
	if (cache.size > 8) cache.delete(cache.keys().next().value!);
	p.catch(() => cache.get(key) === p && cache.delete(key));
	return p;
}
