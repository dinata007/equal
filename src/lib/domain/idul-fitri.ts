/**
 * Tanggal Idul Fitri (1 Syawal) versi pemerintah RI, dipakai kartu Perbandingan Menjelang Idul Fitri.
 * Tahun yang belum terjadi = perkiraan hisab; di kartu tanggal bisa diubah pengguna (disimpan di browser).
 */
export const IDUL_FITRI: Record<number, string> = {
	2019: '2019-06-05',
	2020: '2020-05-24',
	2021: '2021-05-13',
	2022: '2022-05-02',
	2023: '2023-04-22',
	2024: '2024-04-10',
	2025: '2025-03-31',
	2026: '2026-03-21',
	2027: '2027-03-10'
};

/** panjang jendela perbandingan: 3 bulan × 30 hari sebelum hari raya, hari raya tidak ikut */
export const LEBARAN_DAYS = 90;
/** satu "bulan" menjelang Lebaran = 30 hari dihitung mundur dari hari raya */
export const LEBARAN_MONTH = 30;
