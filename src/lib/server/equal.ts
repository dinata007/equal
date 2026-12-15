/**
 * Cakupan aplikasi Equal: hanya brand Equal & toko EQUALTREV, untuk semua pengguna (termasuk admin).
 * Database EQUAL masih berisi data brand/toko lain dari aplikasi lama; aturan ini menyaringnya di server.
 */

/** brand Equal di M_PRODUK_BRAND: A = EQUALTREV, E = EQUALTREV SPL */
export const EQUAL_BRANDS = ['A', 'E'];

/**
 * Toko Equal = nama memuat "EQUALTREV" (mis. T002 TOKO EQUALTREV PARAHYANGAN, T011 TOKO ONLINE EQUALTREV).
 * Kolom brand_id M_TOKO tidak bisa dipakai: kosong di sebagian besar toko & tidak konsisten.
 * @param alias alias tabel M_TOKO di query (kosong = tanpa alias)
 */
export const equalToko = (alias = '') => `UPPER(${alias ? `${alias}.` : ''}nama) LIKE '%EQUALTREV%'`;

/** toko fisik TOKO EQUALTREV PARAHYANGAN (M_TOKO T002); laporan Mutasi Stok Toko hanya untuk toko ini */
export const TOKO_PARAHYANGAN = 'T002';

/** subquery kode toko Equal, untuk `kolom_toko IN ${EQUAL_TOKO_IDS}` */
export const EQUAL_TOKO_IDS = `(SELECT toko_id FROM dbo.M_TOKO WHERE ${equalToko()})`;
