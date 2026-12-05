/**
 * Regras puras do mercado (sem I/O). Dinheiro em centavos inteiros.
 */

/** Faixa de preço permitida por unidade, em relação ao preço de referência NPC. */
export function priceBounds(referencePrice: number, minPct: number, maxPct: number): { min: number; max: number } {
  const min = Math.max(1, Math.ceil((referencePrice * minPct) / 100));
  const max = Math.max(min, Math.floor((referencePrice * maxPct) / 100));
  return { min, max };
}

/** Unidades de transporte necessárias para `quantity` unidades. */
export function transportNeeded(quantity: number, capacityPerUnit: number): number {
  return Math.ceil(quantity / capacityPerUnit);
}

/** Taxa cobrada do vendedor sobre o valor bruto da venda (floor, em centavos). */
export function tradeFee(grossCents: number, feeBp: number): number {
  return Math.floor((grossCents * feeBp) / 10000);
}

/**
 * Transporte devolvido ao vendedor quando a oferta termina (concluída ou cancelada):
 * o que foi reservado menos o necessário para o que de fato foi vendido.
 */
export function transportRefund(reserved: number, filled: number, capacityPerUnit: number): number {
  return reserved - transportNeeded(filled, capacityPerUnit);
}

/** Quantas unidades uma compra consegue levar com o caixa disponível. */
export function affordableUnits(money: number, pricePerUnit: number, want: number): number {
  return Math.max(0, Math.min(want, Math.floor(money / pricePerUnit)));
}
