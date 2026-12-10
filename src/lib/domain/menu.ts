/**
 * Struktur menu = sumber tunggal untuk navigasi, routing, breadcrumb & hak akses.
 * Path halaman (mis. /toko/transaksi/penjualan) sekaligus menjadi kunci izin.
 */
import {
	ArrowLeftRight,
	BadgePercent,
	BookText,
	Boxes,
	Building,
	CalendarCheck,
	ChartColumn,
	ClipboardCheck,
	ClipboardList,
	HandCoins,
	KeyRound,
	Lock,
	MapPin,
	Package,
	PackageCheck,
	PackageMinus,
	ReceiptText,
	Settings,
	ShoppingCart,
	Store,
	Tags,
	Undo2,
	UserCheck,
	Users,
	Warehouse
} from '@lucide/svelte';
import * as M from './defs/masters';
import * as T from './defs/transactions';
import type { CustomPage, MenuNode, PageDef, ReportPage, TxDef } from './types';

const R = (component: ReportPage, props?: Record<string, any>): PageDef => ({ kind: 'report', component, props });
const C = (component: CustomPage, props?: Record<string, any>): PageDef => ({ kind: 'custom', component, props });

const stockReports = (itemTable: string, scope: string, extra: MenuNode[] = []): MenuNode => ({
	slug: 'report',
	label: 'Report',
	children: [
		{ slug: 'mutasi-stok', label: 'Mutasi Stok', icon: ArrowLeftRight, page: R('mutasi-stok', { itemTable, scope }) },
		{ slug: 'kartu-stok', label: 'Kartu Stok', icon: BookText, page: R('kartu-stok', { itemTable, scope }) },
		...extra
	]
});
const closing = (scope: string): MenuNode => ({ slug: 'closing-stok', label: 'Closing Stok', icon: Lock, page: C('closing-stok', { scope }) });

export const MENU: MenuNode[] = [
	{
		slug: 'inventory',
		label: 'Inventory',
		icon: Warehouse,
		description: 'Gudang barang jadi & distribusi toko',
		children: [
			{
				slug: 'master',
				label: 'Master',
				children: [
					{ slug: 'produk', label: 'Produk', icon: Package, page: C('atribut', { set: 'produk' }) },
					{ slug: 'supplier', label: 'Supplier', icon: Building, page: M.supplier }
				]
			}
		]
	},
	{
		slug: 'toko',
		label: 'Toko',
		icon: Store,
		description: 'Operasional outlet & POS',
		children: [
			{
				slug: 'master',
				label: 'Master',
				children: [
					{ slug: 'toko', label: 'Toko', icon: Store, page: M.store },
					{ slug: 'customer', label: 'Customer', icon: Users, page: M.customer }
				]
			},
			{
				slug: 'transaksi',
				label: 'Transaksi',
				children: [
					{ slug: 'terima-barang', label: 'Terima Barang', icon: PackageCheck, page: T.storeReceipt },
					{ slug: 'retur-barang', label: 'Retur Barang', icon: PackageMinus, page: T.storeReturn },
					{ slug: 'penjualan', label: 'Penjualan', icon: ShoppingCart, page: T.storeSale },
					{ slug: 'retur-penjualan', label: 'Retur Penjualan', icon: Undo2, page: T.storeSaleReturn }
				]
			},
			stockReports('products', 'TOKO', [
				{ slug: 'penjualan', label: 'Penjualan', icon: ReceiptText, page: R('report-penjualan') },
				{ slug: 'report-supplier', label: 'Supplier', icon: ChartColumn, page: R('report-supplier') },
				{ slug: 'customer', label: 'Customer', icon: MapPin, page: R('report-customer') }
			]),
			{
				slug: 'utility',
				label: 'Utility',
				children: [closing('TOKO'), { slug: 'stok-opname', label: 'Stok Opname', icon: ClipboardCheck, page: T.stockOpname }]
			}
		]
	},
	{
		slug: 'hr',
		label: 'HR',
		icon: Users,
		description: 'Pegawai, absensi & perizinan',
		children: [
			{
				slug: 'master',
				label: 'Master',
				children: [
					{ slug: 'pegawai', label: 'Pegawai', icon: UserCheck, page: C('pegawai') },
					{ slug: 'umr', label: 'UMR', icon: BadgePercent, page: M.umr },
					{ slug: 'tunjangan', label: 'Tunjangan Pegawai', icon: HandCoins, page: M.allowance },
					{ slug: 'atribut-pegawai', label: 'Atribut Pegawai', icon: Tags, page: C('atribut', { set: 'pegawai' }) }
				]
			},
			{
				slug: 'transaksi',
				label: 'Transaksi',
				children: [
					{ slug: 'absensi', label: 'Absensi', icon: CalendarCheck, page: T.attendance },
					{ slug: 'perizinan', label: 'Perizinan', icon: ClipboardList, page: T.leave }
				]
			},
			{ slug: 'report', label: 'Report', children: [{ slug: 'absensi', label: 'Absensi', icon: ChartColumn, page: R('absensi') }] }
		]
	},
	{
		slug: 'pengaturan',
		label: 'Pengaturan',
		icon: Settings,
		description: 'Pengguna & hak akses',
		children: [
			{ slug: 'pengguna', label: 'Pengguna & Hak Akses', icon: KeyRound, page: C('pengguna'), adminOnly: true }
		]
	}
];

/* ---------- build index ---------- */
export interface Leaf extends MenuNode {
	path: string;
	trail: string[];
	module: MenuNode;
	page: PageDef;
}
export const LEAVES: Leaf[] = [];
const byPath = new Map<string, MenuNode>();

(function walk(nodes: MenuNode[], base: string, trail: string[], module?: MenuNode) {
	for (const n of nodes) {
		n.path = `${base}/${n.slug}`;
		n.trail = [...trail, n.label];
		byPath.set(n.path, n);
		const mod = module ?? n;
		if (n.children) walk(n.children, n.path, n.trail, mod);
		else if (n.page) {
			const leaf = n as Leaf;
			leaf.module = mod;
			LEAVES.push(leaf);
		}
	}
})(MENU, '', []);

/** menu yang diatur lewat sakelar hak akses (tanpa menu khusus admin) */
export const GRANTABLE = LEAVES.filter((l) => !l.adminOnly);
const ADMIN_ONLY = new Set(LEAVES.filter((l) => l.adminOnly).map((l) => l.path));
export const isAdminOnly = (path: string) => ADMIN_ONLY.has(path);
const GRANT_PATHS = new Set(GRANTABLE.map((l) => l.path));
export const isGrantable = (path: string) => GRANT_PATHS.has(path);

const leafByPath = new Map(LEAVES.map((l) => [l.path, l]));
export const leafOf = (path: string) => leafByPath.get(path);

export const findNode = (path: string) => byPath.get(path.replace(/\/$/, ''));
export const isLeaf = (n?: MenuNode): n is Leaf => !!n?.page;
/** Rantai node dari modul hingga node (untuk breadcrumb) */
export function chain(path: string): MenuNode[] {
	const parts = path.split('/').filter(Boolean);
	return parts.map((_, i) => byPath.get('/' + parts.slice(0, i + 1).join('/'))).filter((n): n is MenuNode => !!n);
}

/** Semua definisi transaksi beserta path & labelnya (untuk ledger stok/AR/AP/kas/jurnal) */
export const TX: { def: TxDef; path: string; label: string }[] = LEAVES.filter((l) => l.page.kind === 'transaction').map(
	(l) => ({ def: l.page as TxDef, path: l.path, label: l.label })
).concat({ def: T.salesOrder, path: '', label: 'Penjualan Grosir (Legacy)' });
export const txByTable = (table: string) => TX.find((t) => t.def.table === table);

/** Filter pohon menu berdasarkan izin view */
export function visibleTree(nodes: MenuNode[], can: (path: string) => boolean): MenuNode[] {
	const out: MenuNode[] = [];
	for (const n of nodes) {
		if (n.children) {
			const ch = visibleTree(n.children, can);
			if (ch.length) out.push({ ...n, children: ch });
		} else if (can(n.path!)) out.push(n);
	}
	return out;
}
export const firstLeaf = (n: MenuNode): MenuNode | undefined => (n.children ? n.children.map(firstLeaf).find(Boolean) : n);
