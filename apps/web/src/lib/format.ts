const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** Converte centavos (inteiro) em texto monetário. Nunca use float para dinheiro. */
export function formatMoney(cents: number): string {
  return brl.format(cents / 100);
}

/** Duração em segundos -> "2h 05min", "9min 03s", "45s". Valores negativos viram "0s". */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}min`;
  if (m > 0) return `${m}min ${String(sec).padStart(2, '0')}s`;
  return `${sec}s`;
}
