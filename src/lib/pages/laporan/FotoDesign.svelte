<script lang="ts">
	/** Foto satu design (kode model) untuk popup laporan, hanya lihat. Unggah / hapus foto ada di menu Produk (FotoPanel.svelte). */
	import { ImageOff } from '@lucide/svelte';
	import { ApiError, api } from '#lib/util/api.ts';

	let { model, name }: { model: string; name: string } = $props();

	const base = $derived(`/api/produk-foto/${encodeURIComponent(model)}`);
	let fotos = $state<string[]>([]);
	let view = $state(0);
	let loading = $state(true);
	let error = $state('');
	/** file foto yang gagal ditampilkan */
	let gagal = $state('');

	$effect(() => {
		const url = base;
		let batal = false;
		loading = true;
		error = gagal = '';
		fotos = [];
		view = 0;
		api<{ fotos: { name: string }[] }>(url)
			.then((r) => !batal && (fotos = r.fotos.map((f) => f.name)))
			.catch((e) => !batal && (error = e instanceof ApiError ? e.message : 'Foto gagal dimuat'))
			.finally(() => !batal && (loading = false));
		return () => (batal = true);
	});

	const src = (f: string) => `${base}/${encodeURIComponent(f)}`;
</script>

{#if loading}
	<div class="grid h-64 place-items-center text-sm text-stone-500">Memuat foto…</div>
{:else if error}
	<div class="grid h-64 place-items-center text-center text-sm text-rose-600" role="alert">{error}</div>
{:else if !fotos.length}
	<div class="flex h-64 flex-col items-center justify-center gap-2 text-sm text-stone-500">
		<ImageOff class="size-8 text-stone-400" />
		Belum ada foto untuk design ini
	</div>
{:else}
	{@const f = fotos[view]}
	<div class="grid h-[55dvh] max-h-[32rem] place-items-center overflow-hidden rounded-2xl bg-stone-100 dark:bg-stone-800">
		{#if gagal === f}
			<span class="text-sm text-rose-600" role="alert">Foto gagal ditampilkan</span>
		{:else}
			{#key f}<img src={src(f)} alt="Foto {name}" class="size-full min-h-0 object-contain" onerror={() => (gagal = f)} />{/key}
		{/if}
	</div>
	{#if fotos.length > 1}
		<div class="mt-3 flex gap-2 overflow-x-auto p-1">
			{#each fotos as t, i (t)}
				<button
					type="button"
					aria-label="Foto {i + 1} dari {fotos.length}"
					aria-pressed={i === view}
					class="size-16 shrink-0 overflow-hidden rounded-xl bg-stone-100 dark:bg-stone-800 {i === view ? 'ring-2 ring-stone-900 dark:ring-stone-100' : 'opacity-70 hover:opacity-100'}"
					onclick={() => (view = i)}><img src={src(t)} alt="" loading="lazy" class="size-full object-cover" /></button
				>
			{/each}
		</div>
	{/if}
{/if}
