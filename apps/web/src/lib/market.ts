/** Regras de apresentação do mercado (espelham o servidor; a validação final é sempre do servidor). */

/**
 * Converte um valor digitado em reais em centavos inteiros.
 * Com vírgula, ela é o decimal e o ponto é milhar ("1.250,75"). Sem vírgula, o ponto é decimal ("4.5").
 */
export function reaisToCents(input: string): number {
  const t = input.trim();
  const normalized = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 100);
}

/** Unidades de transporte necessárias: 1 por 100 unidades, arredondando para cima. */
export function transportFor(quantity: number, capacityPerUnit = 100): number {
  if (quantity <= 0) return 0;
  return Math.ceil(quantity / capacityPerUnit);
}

/** Taxa de transação do vendedor (3%), em centavos, sobre o bruto. */
export function feeOn(grossCents: number, bp = 300): number {
  return Math.floor((grossCents * bp) / 10000);
}
