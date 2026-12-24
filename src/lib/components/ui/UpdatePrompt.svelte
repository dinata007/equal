<script lang="ts">
	/**
	 * "Versi baru tersedia": muncul otomatis bila server sudah di-update (SvelteKit `updated`: cek tiap 5 menit, saat aplikasi
	 * dibuka lagi / kembali aktif, dan dari header respons server). Berlaku di browser maupun aplikasi terpasang (PWA Android / iPhone).
	 * "Perbarui" = ambil service worker baru lalu muat ulang; "Nanti" = sembunyikan 10 menit (supaya isian yang belum disimpan tidak hilang),
	 * sesudah itu muncul lagi sampai diperbarui.
	 */
	import { updated } from '$app/state';
	import { RefreshCw } from '@lucide/svelte';

	const SNOOZE_MS = 10 * 60_000;
	let snoozeUntil = $state(0);
	let now = $state(Date.now());
	let busy = $state(false);

	// jam kecil untuk "Nanti": cek ulang tiap 30 detik saja
	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 30_000);
		return () => clearInterval(t);
	});

	const show = $derived(updated.current && now >= snoozeUntil);

	function later() {
		snoozeUntil = Date.now() + SNOOZE_MS;
		now = Date.now();
	}

	async function refresh() {
		busy = true;
		try {
			// pastikan service worker versi baru terpasang dulu (aset lama di cache dibuang saat aktif), maks. 4 detik
			const reg = await navigator.serviceWorker?.getRegistration();
			if (reg) {
				const changed = new Promise<void>((resolve) => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
				await reg.update().catch(() => {});
				if (reg.installing || reg.waiting) await Promise.race([changed, new Promise((r) => setTimeout(r, 4000))]);
			}
		} finally {
			location.reload();
		}
	}
</script>

{#if show}
	<div class="fixed inset-x-0 top-0 z-[80] flex justify-center px-3 pt-[max(0.5rem,env(safe-area-inset-top))]" role="alert" aria-live="assertive">
		<div class="flex w-full max-w-md items-center gap-3 rounded-2xl border border-stone-200 bg-white px-4 py-3 shadow-xl dark:border-stone-700 dark:bg-stone-900">
			<RefreshCw class="size-5 shrink-0 text-stone-500 {busy ? 'animate-spin' : ''}" aria-hidden="true" />
			<div class="min-w-0 flex-1">
				<p class="text-sm font-semibold">Versi baru tersedia</p>
				<p class="text-xs text-stone-500">Perbarui aplikasi untuk memakai versi terbaru.</p>
			</div>
			<button type="button" class="btn btn-ghost btn-sm" onclick={later} disabled={busy}>Nanti</button>
			<button type="button" class="btn btn-primary btn-sm" onclick={refresh} disabled={busy}>{busy ? 'Memperbarui…' : 'Perbarui'}</button>
		</div>
	</div>
{/if}
