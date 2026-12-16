/**
 * Perkiraan kebutuhan produksi per kategori per bulan untuk tahun rencana P, dari penjualan tahun sebelumnya (P−1),
 * disejajarkan menurut hari Lebaran: di sekitar Idul Fitri (LEBARAN_DAYS hari sebelum s.d. LEBARAN_AFTER hari sesudah)
 * hari ke-n sebelum/sesudah Lebaran P diambil dari hari ke-n sebelum/sesudah Lebaran P−1; di luar itu tanggal kalender yang sama.
 *
 * kebutuhan(hari) = penjualan dasar × tren × cadangan
 * - penjualan dasar: penjualan P−1 pada hari padanannya; bila hari itu belum lengkap (P−1 = tahun berjalan), diperkirakan dari
 *   padanannya di P−2 × tren P−1
 * - tren per kategori = penjualan P−1 ÷ penjualan P−2 pada hari-hari padanan yang sudah lengkap (dibatasi 0,5–2)
 * - cadangan 10%
 * Data harian dari toko-stock-report.ts tokoJualTigaTahun (year−2 … year).
 */
import { IDUL_FITRI, LEBARAN_DAYS } from './idul-fitri.ts';

/** hari sesudah Lebaran yang ikut disejajarkan (libur & sepi sesudah hari raya) */
export const LEBARAN_AFTER = 14;
export const CADANGAN = 1.1;
const TREND_MIN = 0.5;
const TREND_MAX = 2;
const DAY = 864e5;

export interface JualHarian {
	/** tahun terakhir data; data mulai 1 Jan (year − 2) */
	year: number;
	asOf: string;
	cats: string[];
	/** [indeks kategori, hari ke-n sejak 1 Jan (year−2), qty] */
	rows: number[];
}

export interface RencanaProduksi {
	plan: number;
	base: number;
	cats: string[];
	/** kebutuhan[kategori][bulan 0–11] (pcs, sudah termasuk tren & cadangan) */
	kebutuhan: number[][];
	/** realisasi jual tahun rencana (null bila tahun rencana belum berjalan); bulan yang belum berjalan = 0 */
	realisasi: number[][] | null;
	/** bulan terakhir yang sudah ada realisasinya (0 = belum ada) */
	realisasiMonths: number;
	/** tren per kategori (P−1 ÷ P−2) */
	tren: number[];
	/** tanggal Lebaran tahun rencana & tahun dasar (null bila tidak ada di daftar) */
	lebaran: string | null;
	lebaranBase: string | null;
	/** porsi kebutuhan setahun yang memakai perkiraan (tahun dasar belum lengkap), 0–1 */
	estimated: number;
}

const utc = (s: string) => Date.parse(s + 'T00:00:00Z');
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);

/** padanan tanggal t (tahun y) di tahun y−1 */
export function padanan(t: number, y: number): number {
	const L = IDUL_FITRI[y];
	const Lb = IDUL_FITRI[y - 1];
	if (L && Lb) {
		const off = Math.round((t - utc(L)) / DAY);
		if (off >= -LEBARAN_DAYS && off <= LEBARAN_AFTER) return utc(Lb) + off * DAY;
	}
	const d = new Date(t);
	// 29 Feb → 28 Feb
	const day = Math.min(d.getUTCDate(), new Date(Date.UTC(y - 1, d.getUTCMonth() + 1, 0)).getUTCDate());
	return Date.UTC(y - 1, d.getUTCMonth(), day);
}

export function rencanaProduksi(data: JualHarian, plan: number): RencanaProduksi {
	const start = Date.UTC(data.year - 2, 0, 1);
	const end = Date.UTC(data.year + 1, 0, 1);
	const nDays = Math.round((end - start) / DAY);
	const asOf = utc(data.asOf);
	const nCat = data.cats.length;
	const daily = Array.from({ length: nCat }, () => new Float64Array(nDays));
	for (let i = 0; i < data.rows.length; i += 3) daily[data.rows[i]][data.rows[i + 1]] += data.rows[i + 2];
	const at = (k: number, t: number) => {
		const i = Math.round((t - start) / DAY);
		return i >= 0 && i < nDays ? daily[k][i] : 0;
	};
	const base = plan - 1;
	// hari-hari tahun dasar yang sudah lengkap (sebelum hari ini)
	const baseDays: number[] = [];
	for (let t = Date.UTC(base, 0, 1); t < Date.UTC(base + 1, 0, 1) && t < asOf; t += DAY) baseDays.push(t);
	const tren = daily.map((_, k) => {
		let now = 0;
		let prev = 0;
		for (const t of baseDays) {
			now += at(k, t);
			prev += at(k, padanan(t, base));
		}
		return prev > 0 ? Math.min(TREND_MAX, Math.max(TREND_MIN, now / prev)) : 1;
	});

	const kebutuhan = Array.from({ length: nCat }, () => Array(12).fill(0));
	let estimated = 0;
	let total = 0;
	for (let t = Date.UTC(plan, 0, 1); t < Date.UTC(plan + 1, 0, 1); t += DAY) {
		const m = new Date(t).getUTCMonth();
		const b = padanan(t, plan);
		const complete = b < asOf;
		for (let k = 0; k < nCat; k++) {
			const dasar = complete ? at(k, b) : at(k, padanan(b, base)) * tren[k];
			const v = dasar * tren[k] * CADANGAN;
			kebutuhan[k][m] += v;
			total += v;
			if (!complete) estimated += v;
		}
	}
	for (const row of kebutuhan) for (let m = 0; m < 12; m++) row[m] = Math.round(row[m]);

	let realisasi: number[][] | null = null;
	let realisasiMonths = 0;
	if (Date.UTC(plan, 0, 1) < asOf && plan <= data.year) {
		realisasi = Array.from({ length: nCat }, () => Array(12).fill(0));
		for (let t = Date.UTC(plan, 0, 1); t < Date.UTC(plan + 1, 0, 1) && t <= asOf; t += DAY) {
			const m = new Date(t).getUTCMonth();
			realisasiMonths = m + 1;
			for (let k = 0; k < nCat; k++) realisasi[k][m] += at(k, t);
		}
	}
	return {
		plan,
		base,
		cats: data.cats,
		kebutuhan,
		realisasi,
		realisasiMonths,
		tren,
		lebaran: IDUL_FITRI[plan] ?? null,
		lebaranBase: IDUL_FITRI[base] ?? null,
		estimated: total ? estimated / total : 0
	};
}

export { ymd as tanggalISO };
