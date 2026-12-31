<script lang="ts">
	/**
	 * Kartu Dashboard: barang masuk, jual & stok akhir hari toko dalam satu bulan (tab kategori, lalu tab bulan Jan–Des tahun periode terpilih),
	 * grafik satu sumbu (garis / batang), semua tanggal tampil. Data /api/stok-bulanan (stok-bulanan.ts); rumus stok sama dengan kartu Stok Toko.
	 */
	import MultiLine, { type ChartKind, type LineSeries } from '#lib/components/chart/MultiLine.svelte';
	import type { StokBulananData } from '#lib/server/stok-bulanan.ts';
	import { ApiError, api } from '#lib/util/api.ts';
	import { num, short } from '#lib/util/format.ts';

	let { year, refresh = 0 }: { year: number; /** naik saat Dashboard di-refresh → muat ulang paksa */ refresh?: number } = $props();

	const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
	const DOW = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

	const now = new Date();
	/** tahun berjalan: bulan sesudah bulan ini belum bisa dipilih */
	const maxMonth = $derived(year === now.getFullYear() ? now.getMonth() + 1 : 12);
	let monthSel = $state<number | null>(null);
	/** bulan terpilih; default (atau bila melewati bulan berjalan) = bulan terakhir yang ada */
	const month = $derived(monthSel != null && monthSel <= maxMonth ? monthSel : maxMonth);

	let data = $state<StokBulananData | null>(null);
	let loading = $state(false);
	let error = $state('');
	let seq = 0;
	let lastRefresh = 0;
	$effect(() => {
		const [y, m] = [year, month];
		const fresh = refresh !== lastRefresh;
		lastRefresh = refresh;
		const my = ++seq;
		loading = true;
		error = '';
		api<StokBulananData>(`/api/stok-bulanan?year=${y}&month=${m}${fresh ? '&fresh=1' : ''}`)
			.then((d) => my === seq && (data = d))
			.catch((e) => my === seq && (error = e instanceof ApiError ? e.message : 'Data masuk, jual & stok gagal dimuat'))
			.finally(() => my === seq && (loading = false));
	});
	/** data yang tampil hanya bila sesuai bulan terpilih (hindari sekilas bulan lama) */
	const cur = $derived(data && data.year === year && data.month === month ? data : null);

	let measure = $state<'qty' | 'nilai'>('qty');
	const isQty = $derived(measure === 'qty');
	const fmt = $derived(isQty ? (v: number) => `${num(v)} pcs` : short);
	/* tab kategori: '' = semua; kategori yang tidak ada di bulan ini dianggap semua */
	let katSel = $state('');
	const kat = $derived(cur?.cats.includes(katSel) ? katSel : '');
	/** per hari untuk kategori terpilih: [tanggal, masuk qty, masuk nilai, jual qty, jual nilai, stok qty, stok nilai, booking qty, booking nilai, input booking qty, input booking nilai] (stok kumulatif dari saldo awal) */
	const days = $derived.by<number[][]>(() => {
		if (!cur) return [];
		const ki = kat ? cur.cats.indexOf(kat) : -1;
		const n = cur.days;
		// 12 angka per baris server (lihat stok-bulanan.ts); data lama tanpa input booking = 10, tanpa booking = 8
		const stride = cur.stride ?? 8;
		const agg = Array.from({ length: n + 1 }, () => Array<number>(10).fill(0));
		for (let i = 0; i < cur.rows.length; i += stride) {
			if (ki >= 0 && cur.rows[i] !== ki) continue;
			const d = cur.rows[i + 1];
			if (d > n) continue;
			for (let j = 0; j < stride - 2; j++) agg[d][j] += cur.rows[i + 2 + j];
		}
		let sq = agg[0][4];
		let sn = agg[0][5];
		const out: number[][] = [];
		for (let d = 1; d <= n; d++) {
			sq += agg[d][4];
			sn += agg[d][5];
			out.push([d, agg[d][0], agg[d][1], agg[d][2], agg[d][3], sq, sn, agg[d][6], agg[d][7], agg[d][8], agg[d][9]]);
		}
		return out;
	});
	/** saldo awal bulan (S_AWAL_TOKO) untuk kategori terpilih: baris tanggal 0 */
	const saldoAwal = $derived.by(() => {
		if (!cur) return 0;
		const ki = kat ? cur.cats.indexOf(kat) : -1;
		let t = 0;
		for (let i = 0; i < cur.rows.length; i += cur.stride ?? 8) {
			if (cur.rows[i + 1] === 0 && (ki < 0 || cur.rows[i] === ki)) t += cur.rows[i + (isQty ? 6 : 7)];
		}
		return t;
	});
	/** booking akumulasi: dijumlah dari tanggal 1 s.d. tanggal itu */
	const bookingKum = $derived.by(() => {
		let t = 0;
		return days.map((d) => (t += isQty ? d[7] : d[8]));
	});
	/** tampilkan garis saldo awal & saldo akhir (stok)? "Tanpa saldo" → skala grafik mengikuti masuk / jual / booking saja (garis kecil lebih terbaca) */
	let withStok = $state(true);
	/** bentuk grafik; di tampilan batang stok & booking akumulasi tetap garis (posisi, bukan arus harian) */
	let kind = $state<ChartKind>('line');
	const KINDS: { value: ChartKind; label: string }[] = [
		{ value: 'line', label: 'Garis' },
		{ value: 'bar', label: 'Batang' }
	];
	/** urutan ini juga urutan legenda & keterangan saat kursor di grafik */
	const series = $derived<LineSeries[]>([
		// saldo awal hari = saldo akhir hari sebelumnya; tanggal 1 = saldo awal bulan
		...(withStok ? [{ key: 'awal', label: 'Saldo awal', color: 'var(--viz-muted)', line: true, values: days.map((_, i) => (i ? days[i - 1][isQty ? 5 : 6] : saldoAwal)) }] : []),
		{ key: 'masuk', label: 'Barang masuk', color: 'var(--viz-1)', values: days.map((d) => (isQty ? d[1] : d[2])) },
		{ key: 'input', label: 'Input booking', color: 'var(--viz-4)', values: days.map((d) => (isQty ? d[9] : d[10])) },
		{ key: 'jual', label: 'Barang jual', color: 'var(--viz-ink)', values: days.map((d) => (isQty ? d[3] : d[4])) },
		{ key: 'booking', label: 'Booking', color: 'var(--viz-red)', line: true, values: bookingKum },
		...(withStok ? [{ key: 'stok', label: 'Saldo akhir', color: 'var(--viz-3)', line: true, values: days.map((d) => (isQty ? d[5] : d[6])) }] : [])
	]);
	const totalMasuk = $derived(days.reduce((t, d) => t + (isQty ? d[1] : d[2]), 0));
	const totalJual = $derived(days.reduce((t, d) => t + (isQty ? d[3] : d[4]), 0));
	const totalBooking = $derived(bookingKum.at(-1) ?? 0);
	const totalInput = $derived(days.reduce((t, d) => t + (isQty ? d[9] : d[10]), 0));
	const last = $derived(days.at(-1));
	const dow = (d: number) => DOW[new Date(year, month - 1, d).getDay()];
	const segCls = (on: boolean) => `h-8 rounded-[10px] px-3 text-sm font-medium transition ${on ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100' : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`;
</script>

<section class="card mb-4 min-w-0 p-4 sm:p-5">
	<div class="mb-3 flex flex-wrap items-start justify-between gap-3">
		<div>
			<h2 class="font-medium">Barang Masuk, Jual & Stok · {kat ? `${kat} · ` : ''}{MONTHS[month - 1]} {year}</h2>
			<div class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-500">
				{#each series as s (s.key)}
					<span class="inline-flex items-center gap-1.5"><span class="{kind === 'bar' && !s.line ? 'size-2.5 rounded-sm' : 'h-0.5 w-4 rounded-full'}" style="background:{s.color}"></span>{s.label}</span>
				{/each}
				{#if loading && cur}<span class="text-stone-400">· memperbarui…</span>{/if}
			</div>
		</div>
		<div class="flex flex-wrap items-center gap-2">
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Bentuk grafik">
				{#each KINDS as k (k.value)}
					<button type="button" class={segCls(kind === k.value)} aria-pressed={kind === k.value} onclick={() => (kind = k.value)}>{k.label}</button>
				{/each}
			</div>
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Saldo di grafik">
				<button type="button" class={segCls(withStok)} aria-pressed={withStok} onclick={() => (withStok = true)}>Saldo</button>
				<button type="button" class={segCls(!withStok)} aria-pressed={!withStok} onclick={() => (withStok = false)}>Tanpa saldo</button>
			</div>
			<div class="inline-flex rounded-xl bg-stone-100 p-0.5 dark:bg-stone-800" role="group" aria-label="Isi grafik masuk, jual & stok">
				<button type="button" class={segCls(isQty)} aria-pressed={isQty} onclick={() => (measure = 'qty')}>Qty</button>
				<button type="button" class={segCls(!isQty)} aria-pressed={!isQty} onclick={() => (measure = 'nilai')}>Nilai</button>
			</div>
		</div>
	</div>

	<!-- tab kategori -->
	{#if cur && cur.cats.length > 1}
		<div class="scroll-tabs -mx-1 mb-2 flex gap-1 overflow-x-auto px-1" role="tablist" aria-label="Kategori">
			{#each ['', ...cur.cats] as k (k)}
				<button
					type="button"
					role="tab"
					aria-selected={kat === k}
					class="shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition {kat === k ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900' : 'bg-stone-100 text-stone-600 hover:text-stone-900 dark:bg-stone-800 dark:text-stone-300 dark:hover:text-stone-100'}"
					onclick={() => (katSel = k)}>{k || 'Semua'}</button
				>
			{/each}
		</div>
	{/if}

	<!-- tab bulan -->
	<div class="scroll-tabs -mx-1 mb-3 flex gap-1 overflow-x-auto px-1" role="tablist" aria-label="Bulan">
		{#each MON as m, i (m)}
			<button
				type="button"
				role="tab"
				aria-selected={month === i + 1}
				disabled={i + 1 > maxMonth}
				title={i + 1 > maxMonth ? 'Belum berjalan' : `${MONTHS[i]} ${year}`}
				class="shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-40 {month === i + 1 ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900' : 'bg-stone-100 text-stone-600 hover:text-stone-900 dark:bg-stone-800 dark:text-stone-300 dark:hover:text-stone-100'}"
				onclick={() => (monthSel = i + 1)}>{m}</button
			>
		{/each}
	</div>

	{#if error}
		<p class="py-8 text-center text-sm text-rose-600 dark:text-rose-400">{error}</p>
	{:else if !cur}
		<p class="py-16 text-center text-sm text-stone-400">Memuat data {MONTHS[month - 1]} {year}…</p>
	{:else}
		<MultiLine
			{series}
			{kind}
			labels={days.map((d) => String(d[0]))}
			titles={days.map((d) => `${dow(d[0])}, ${d[0]} ${MONTHS[month - 1]} ${year}`)}
			{fmt}
			height={260}
			allLabels
			showTotal={false}
			ariaLabel="Barang masuk, jual{withStok ? ', saldo awal dan saldo akhir' : ' dan booking'} {kat ? `kategori ${kat} ` : ''}{MONTHS[month - 1]} {year}"
		/>
		<div class="mt-3 flex flex-wrap gap-x-6 gap-y-1 border-t border-stone-100 pt-3 text-xs text-stone-500 dark:border-stone-800">
			<span>Saldo awal 1 {MON[month - 1]} <b class="font-semibold text-stone-800 dark:text-stone-200">{fmt(saldoAwal)}</b></span>
			<span>Masuk sebulan <b class="font-semibold text-stone-800 dark:text-stone-200">{fmt(totalMasuk)}</b></span>
			<span>Jual sebulan <b class="font-semibold text-stone-800 dark:text-stone-200">{fmt(totalJual)}</b></span>
			<span>Booking 1{last && last[0] > 1 ? `–${last[0]}` : ''} {MON[month - 1]} <b class="font-semibold text-stone-800 dark:text-stone-200">{fmt(totalBooking)}</b></span>
			<span>Input booking sebulan <b class="font-semibold text-stone-800 dark:text-stone-200">{fmt(totalInput)}</b></span>
			{#if last}<span>Saldo akhir {last[0]} {MON[month - 1]} <b class="font-semibold text-stone-800 dark:text-stone-200">{fmt(isQty ? last[5] : last[6])}</b></span>{/if}
		</div>
		<p class="mt-2 text-[11px] leading-snug text-stone-400">
			Toko EQUALTREV, {kat ? `kategori ${kat}` : 'semua kategori'}, per tanggal{cur.asOf ? ' s.d. hari ini' : ''}. Masuk = qty nota TERIMA toko; Jual = qty nota JUAL jenis bayar Transfer & Hutang; Booking = nota JUAL lainnya (booking / tanpa jenis bayar / cash); Garis Booking = akumulasi dari tanggal 1 s.d. tanggal itu, yang lain per hari. Input booking = qty semua nota JUAL menurut tanggal barang pertama diinput, termasuk yang sekarang sudah dibayar (jadi bisa sama dengan barang di Jual / Booking, jangan dijumlah); semuanya tanpa nota batal, online & marketplace tidak termasuk. Saldo awal = saldo akhir hari sebelumnya (tanggal 1 = saldo awal bulan); Saldo akhir = saldo awal bulan + terima − retur − jual − booking + retur jual s.d. akhir hari itu. Nilai = qty × harga beli. Tidak ikut filter dashboard.{cur.ready ? '' : ' Saldo awal bulan ini belum ada, jadi saldo dihitung dari 0.'}
		</p>
	{/if}
</section>
