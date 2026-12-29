/**
 * Sumbu Y grafik: puncak = angka depan dibulatkan ke atas (20rb lebih → 30rb, 2 M lebih → 3 M);
 * jarak garis mengikuti angka depannya supaya label tetap bulat.
 */
export function axisOf(maxValue: number) {
	const max = Math.max(4, maxValue);
	const p = Math.pow(10, Math.floor(Math.log10(max)));
	const lead = Math.ceil(max / p);
	const step = [0.2, 0.5, 0.5, 1, 1, 1, 1, 2, 3, 2][lead - 1];
	return { top: lead * p, ticks: Array.from({ length: Math.round(lead / step) + 1 }, (_, i) => i * step * p) };
}
