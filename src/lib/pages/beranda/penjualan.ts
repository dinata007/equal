/**
 * Data penjualan Dashboard di browser: diambil sekali per sesi aplikasi dari /api/penjualan (pindah halaman tidak
 * memuat ulang), tombol muat ulang meminta data terbaru. Semua penjumlahan & filter dihitung di sini.
 */
import { api } from '#lib/util/api.ts';
import { addDays } from '#lib/util/format.ts';

export interface Channel {
	id: string;
	name: string;
	city: string;
}
export interface Sale {
	date: string;
	ch: string;
	cat: string;
	item: string;
	payment: string;
	qty: number;
	amount: number;
}
interface Docs {
	date: string;
	ch: string;
	cat: string;
	payment: string;
	n: number;
}
interface Raw {
	at: string;
	channels: Channel[];
	customers: Channel[];
	rows: [string, string, string, string, string, number, number][];
	docs: [string, string, string, string, number][];
	models?: Record<string, string>;
}

export class Sales {
	readonly at: Date;
	/** rentang yang dimuat dari server */
	readonly from: string;
	readonly to: string;
	readonly channels: Channel[];
	readonly customers: Channel[];
	readonly payments: string[];
	/** kategori urut tetap (warna mengikuti entitas, bukan peringkat) */
	readonly categories: string[];
	/** nama produk → kode model (foto produk) */
	readonly models: Record<string, string>;
	private rows = new Map<string, Sale[]>();
	private docs = new Map<string, Docs[]>();

	constructor(raw: Raw, from: string, to: string) {
		this.at = new Date(raw.at);
		this.from = from;
		this.to = to;
		this.channels = [...raw.channels].sort((a, b) => a.name.localeCompare(b.name));
		this.customers = [...raw.customers].sort((a, b) => a.name.localeCompare(b.name));
		this.models = raw.models ?? {};
		const total = new Map<string, number>();
		const payments = new Set<string>(['BOOKING']);
		for (const [date, ch, cat, item, payment, qty, amount] of raw.rows) {
			(this.rows.get(date) ?? this.rows.set(date, []).get(date)!).push({ date, ch, cat, item, payment, qty, amount });
			payments.add(payment);
			total.set(cat, (total.get(cat) ?? 0) + amount);
		}
		for (const [date, ch, cat, payment, n] of raw.docs) (this.docs.get(date) ?? this.docs.set(date, []).get(date)!).push({ date, ch, cat, payment, n });
		this.payments = [...payments].sort((a, b) => a.localeCompare(b));
		this.categories = [...total].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
	}

	covers(from: string, to: string) {
		return this.from <= from && this.to >= to;
	}

	/** baris & jumlah transaksi dalam rentang [from, to]; `channel`/`category` kosong = semua */
	pick(from: string, to: string, channel = '', category = '', payment = ''): Slice {
		const rows: Sale[] = [];
		let trx = 0;
		const pays = payment ? payment.split(PAY_SEP) : null;
		for (let d = from; d <= to; d = addDays(d, 1)) {
			for (const r of this.rows.get(d) ?? []) if ((!channel || r.ch === channel) && (!category || r.cat === category) && (!pays || pays.includes(r.payment))) rows.push(r);
			// transaksi berbeda: bila kategori dipilih, hitung per kategori itu; bila tidak, per dokumen utuh
			for (const x of this.docs.get(d) ?? []) if (x.cat === category && (!channel || x.ch === channel) && (!pays || pays.includes(x.payment))) trx += x.n;
		}
		return { rows, trx };
	}
}

export interface Slice {
	rows: Sale[];
	trx: number;
}

export function stats({ rows, trx }: Slice) {
	let sales = 0;
	let qty = 0;
	for (const r of rows) {
		sales += r.amount;
		qty += r.qty;
	}
	return { sales, qty, trx };
}
export type Stats = ReturnType<typeof stats>;

/** Rentang tanggal [from, to] dipotong per `size` hari, dimulai dari `from` */
export function buckets(from: string, to: string, size: number) {
	const out: { from: string; to: string }[] = [];
	for (let d = from; d <= to; d = addDays(d, size)) {
		const end = addDays(d, size - 1);
		out.push({ from: d, to: end < to ? end : to });
	}
	return out;
}

/** Persentase perubahan; null bila pembanding kosong */
export const pctChange = (cur: number, prev: number) => (prev ? ((cur - prev) / Math.abs(prev)) * 100 : null);

/* ---------------- muat ---------------- */

/** rentang + periode pembanding dikirim sekaligus (2 × 360 hari); API penjualan/produksi mengizinkan hingga 720 hari, stok 750 */
export const MAX_DAYS = 360;
/** data terlama di database lama */
export const MIN_DATE = '2020-07-01';

const cache = new Map<string, Promise<Sales>>();

export function loadSales(from: string, to: string, fresh = false, brand = ''): Promise<Sales> {
	const key = `${from}|${to}|${brand}`;
	const hit = cache.get(key);
	if (hit && !fresh) return hit;
	const q = `/api/penjualan?from=${from}&to=${to}${brand ? `&brand=${encodeURIComponent(brand)}` : ''}${fresh ? '&fresh=1' : ''}`;
	const p = api<Raw>(q).then((raw) => new Sales(raw, from, to));
	cache.set(key, p);
	if (cache.size > 6) cache.delete(cache.keys().next().value!);
	p.catch(() => cache.get(key) === p && cache.delete(key));
	return p;
}

/** pemisah nilai filter jenis bayar gabungan, mis. 'TRANSFER+UTANG' = salah satu dari keduanya */
export const PAY_SEP = '+';

/** Nama jenis bayar untuk tampilan (nilai asli database tetap dipakai untuk filter): UTANG ditampilkan HUTANG */
export const payLabel = (value: string): string => {
	if (value.includes(PAY_SEP)) return value.split(PAY_SEP).map(payLabel).join(' + ');
	const v = value.trim();
	return !v ? '(kosong)' : v.toUpperCase() === 'UTANG' ? 'HUTANG' : v;
};

/** pilihan filter jenis bayar: tiap jenis + gabungan TRANSFER + HUTANG (bila keduanya ada) */
export function payOptions(payments: string[]) {
	const opts = payments.map((value) => ({ value, label: payLabel(value) }));
	const combo = ['TRANSFER', 'UTANG'];
	if (combo.every((c) => payments.includes(c))) opts.push({ value: combo.join(PAY_SEP), label: payLabel(combo.join(PAY_SEP)) });
	return opts;
}
