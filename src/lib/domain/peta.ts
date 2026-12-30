/**
 * Penyeragaman nama kota & provinsi customer untuk Peta Penjualan (Report Customer).
 * Data peta: static/geo/indonesia.json, dibuat scripts/build-peta-indonesia.py (Natural Earth + GeoNames);
 * kunci kota di file itu memakai normalisasi yang sama dengan `kotaKey`.
 */

export interface PetaData {
	/** ukuran viewBox */
	w: number;
	h: number;
	/** [NAMA PROVINSI, path SVG] */
	prov: [string, string][];
	/** NAMA KOTA → [x, y, NAMA PROVINSI] */
	kota: Record<string, [number, number, string]>;
}

/** sama dengan norm() di scripts/build-peta-indonesia.py */
export function kotaKey(s: string): string {
	return s
		.toUpperCase()
		.replace(/[^A-Z ]/g, ' ')
		.trim()
		.replace(/^(KOTA|KAB|KABUPATEN|KOTAMADYA|KOTA ADM|KEC|KECAMATAN)\s+/, '')
		.replace(/\s+/g, ' ')
		.trim();
}

/** nama provinsi resmi (Natural Earth) dalam bentuk huruf besar tanpa spasi → nama di peta */
const PROV_CANON = [
	'ACEH', 'BALI', 'BANGKA-BELITUNG', 'BANTEN', 'BENGKULU', 'GORONTALO', 'JAKARTA RAYA', 'JAMBI', 'JAWA BARAT', 'JAWA TENGAH', 'JAWA TIMUR',
	'KALIMANTAN BARAT', 'KALIMANTAN SELATAN', 'KALIMANTAN TENGAH', 'KALIMANTAN TIMUR', 'KEPULAUAN RIAU', 'LAMPUNG', 'MALUKU', 'MALUKU UTARA',
	'NUSA TENGGARA BARAT', 'NUSA TENGGARA TIMUR', 'PAPUA', 'PAPUA BARAT', 'RIAU', 'SULAWESI BARAT', 'SULAWESI SELATAN', 'SULAWESI TENGAH',
	'SULAWESI TENGGARA', 'SULAWESI UTARA', 'SUMATERA BARAT', 'SUMATERA SELATAN', 'SUMATERA UTARA', 'YOGYAKARTA'
];
const compact = (s: string) => s.toUpperCase().replace(/[^A-Z]/g, '');
const PROV_BY_COMPACT = new Map(PROV_CANON.map((p) => [compact(p), p]));
/** singkatan & ejaan lain yang ada di master customer */
const PROV_ALIAS: Record<string, string> = {
	NAD: 'ACEH', NANGGROEACEHDARUSSALAM: 'ACEH', NANGROEACEHDARRUSALAM: 'ACEH', ACEHNAD: 'ACEH',
	KEPULAUANBANGKABELITUNG: 'BANGKA-BELITUNG', BANGKABELITUNG: 'BANGKA-BELITUNG', BABEL: 'BANGKA-BELITUNG', BANGKA: 'BANGKA-BELITUNG', BELITUNG: 'BANGKA-BELITUNG',
	DKIJAKARTA: 'JAKARTA RAYA', JAKARTA: 'JAKARTA RAYA', DKI: 'JAKARTA RAYA',
	JABAR: 'JAWA BARAT', JATENG: 'JAWA TENGAH', JATIM: 'JAWA TIMUR',
	DIYOGYAKARTA: 'YOGYAKARTA', DIY: 'YOGYAKARTA', DAERAHISTIMEWAYOGYAKARTA: 'YOGYAKARTA', JOGJA: 'YOGYAKARTA', JOGJAKARTA: 'YOGYAKARTA',
	KALBAR: 'KALIMANTAN BARAT', KALSEL: 'KALIMANTAN SELATAN', KALTENG: 'KALIMANTAN TENGAH', KALTIM: 'KALIMANTAN TIMUR', KALIMANTANRIMUR: 'KALIMANTAN TIMUR',
	// Kalimantan Utara belum terpisah di peta (Natural Earth) → digabung ke Kalimantan Timur
	KALIMANTANUTARA: 'KALIMANTAN TIMUR', KALTARA: 'KALIMANTAN TIMUR',
	KEPRI: 'KEPULAUAN RIAU', MALUT: 'MALUKU UTARA', NTB: 'NUSA TENGGARA BARAT', NTT: 'NUSA TENGGARA TIMUR',
	SULBAR: 'SULAWESI BARAT', SULSEL: 'SULAWESI SELATAN', SULTENG: 'SULAWESI TENGAH', SULTRA: 'SULAWESI TENGGARA', SULUT: 'SULAWESI UTARA',
	SUMBAR: 'SUMATERA BARAT', SUMSEL: 'SUMATERA SELATAN', SUMUT: 'SUMATERA UTARA',
	// provinsi pemekaran Papua → wilayah lama di peta
	PAPUATENGAH: 'PAPUA', PAPUASELATAN: 'PAPUA', PAPUAPEGUNUNGAN: 'PAPUA', PAPUABARATDAYA: 'PAPUA BARAT', IRIANJAYA: 'PAPUA', IRIANJAYABARAT: 'PAPUA BARAT'
};

/** nama provinsi di peta untuk isian bebas (kolom wilayah, atau kota yang berisi nama provinsi); '' bila tidak dikenali */
export function provKey(s: string | null | undefined): string {
	if (!s) return '';
	let c = compact(s).replace(/^PROVINSI|^PROV/, '').replace(/SUMATRA/g, 'SUMATERA');
	if (PROV_BY_COMPACT.has(c)) return PROV_BY_COMPACT.get(c)!;
	if (PROV_ALIAS[c]) return PROV_ALIAS[c];
	// mis. "ACEH UTARA" (kabupaten) → Aceh; "SUMATERA UTARA MEDAN" → Sumatera Utara: awalan nama provinsi terpanjang
	c = c.replace(/^(KAB|KABUPATEN|KOTA)/, '');
	let best = '';
	for (const [k, p] of PROV_BY_COMPACT) if (c.startsWith(k) && k.length > compact(best).length) best = p;
	return best;
}

/** kunci customer yang provinsinya tidak dikenali / kotanya kosong */
export const NO_PROV = 'Tanpa provinsi';
export const NO_KOTA = 'Tanpa kota';

/**
 * provinsi (nama di peta) & kunci kota seorang customer, dipakai peta & kartu Penjualan per Provinsi supaya angkanya sama.
 * Provinsi = kolom wilayah; bila kosong / tidak dikenali, dari kota (nama provinsi di kolom kota, atau provinsi kota itu di data peta).
 */
export function wilayahCustomer(kota: string | undefined, prov: string | undefined, peta: PetaData | null): { pk: string; ck: string; raw: string } {
	const raw = (kota ?? '').trim() || NO_KOTA;
	const ck = raw === NO_KOTA ? NO_KOTA : kotaKey(raw) || raw.toUpperCase();
	const pk = provKey(prov === 'Tanpa propinsi' ? '' : prov) || (raw === NO_KOTA ? '' : provKey(raw)) || peta?.kota[ck]?.[2] || NO_PROV;
	return { pk, ck, raw };
}

/** "JAWA BARAT" → "Jawa Barat" */
export const namaWilayah = (s: string) => (s === NO_PROV || s === NO_KOTA ? s : s.toLowerCase().replace(/(^|[\s-])\S/g, (m) => m.toUpperCase()));

/** data peta dimuat sekali per sesi (±180 KB, ikut cache service worker) */
let geo: Promise<PetaData> | null = null;
export const loadGeo = () => (geo ??= fetch('/geo/indonesia.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error('Peta gagal dimuat')))));
