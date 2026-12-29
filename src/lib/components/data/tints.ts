/** Warna latar kolom tabel per kelompok (Col.tint) */
import type { Col } from './types.ts';

export const TINTS = ['var(--viz-1)', 'var(--viz-2)', 'var(--viz-3)', 'var(--viz-4)', 'var(--viz-5)', '#8b5cf6', '#14b8a6'];
/** kolom keterangan di depan (nama, kategori, …) */
export const TINT_HEAD = '#64748b';
/** kolom total / setahun */
export const TINT_TOTAL = TINTS[5];
/** kolom tambahan sesudah total (qty, penjualan, margin, …) */
export const TINT_EXTRA = TINTS[6];

/** beri warna tiap kolom menurut `key`-nya; kolom yang tidak dikenali = kolom keterangan */
export const tintCols = <R>(cols: Col<R>[], tint: (key: string) => string | undefined): Col<R>[] => cols.map((c) => ({ ...c, tint: c.tint ?? tint(c.key) ?? TINT_HEAD }));

/** Jan–Des, tiap bulan satu warna; bulan bersebelahan dibuat kontras, tanpa warna TINT_TOTAL & TINT_EXTRA */
export const MONTH_TINTS = ['var(--viz-1)', 'var(--viz-2)', 'var(--viz-3)', 'var(--viz-4)', 'var(--viz-5)', '#06b6d4', '#ef4444', '#84cc16', '#6366f1', '#a16207', '#d946ef', '#eab308'];

/** kolom bulan m1–m12 satu warna per bulan; total; kolom di `extra` */
export const byMonth =
	(extra: string[] = []) =>
	(key: string): string | undefined =>
		/^m\d+$/.test(key) ? MONTH_TINTS[+key.slice(1) - 1] : key === 'total' ? TINT_TOTAL : extra.includes(key) ? TINT_EXTRA : undefined;

/** tabel perbandingan: periode 1, periode 2, perubahan (± % & selisih), porsi */
export const byCompare = (one: string[], two: string[]) => (key: string): string | undefined =>
	one.includes(key) ? TINTS[1] : two.includes(key) ? TINTS[0] : key === 'pct' || key === 'diff' ? TINTS[3] : key === 'share' ? TINT_TOTAL : undefined;

/**
 * Warna otomatis untuk kolom tanpa `tint` (dipakai DataTable), menurut urutan aslinya supaya tetap walau kolom dipindah / disembunyikan:
 * - tabel per bulan (key m1–m12): satu warna per bulan, kolom di depannya abu-abu, total / setahun ungu, sesudahnya hijau toska
 * - tabel lain: kolom pertama abu-abu, kolom berikutnya bergantian (urutan sama dengan CSS .tint-cols di app.css)
 */
export function autoTint<R>(cols: Col<R>[]): Col<R>[] {
	const isMonth = (c: Col<R>) => /^m([1-9]|1[0-2])$/.test(c.key);
	const first = cols.findIndex(isMonth);
	return cols.map((c, i) => {
		if (c.tint) return c;
		if (first < 0) return { ...c, tint: i === 0 ? TINT_HEAD : MONTH_TINTS[(i - 1) % MONTH_TINTS.length] };
		return { ...c, tint: isMonth(c) ? MONTH_TINTS[+c.key.slice(1) - 1] : i < first ? TINT_HEAD : c.key === 'total' || c.key === 'year' ? TINT_TOTAL : TINT_EXTRA };
	});
}
