/**
 * Regras puras de overhead e executivos (sem I/O). Dinheiro em centavos inteiros.
 */

/**
 * Overhead acumulado no intervalo. `rateSeconds` é a soma de (salário/hora × segundos) de todas as fontes.
 * A fração de centavo que sobra vai para `carry`, então nenhum centavo se perde entre liquidações.
 */
export function accrueOverhead(rateSeconds: number, carry: number): { due: number; carry: number } {
  const exact = rateSeconds / 3600 + carry;
  const due = Math.floor(exact + 1e-9);
  return { due, carry: Math.max(0, Math.round((exact - due) * 1e6) / 1e6) };
}

/**
 * Pagamento do overhead: paga atraso e cobrança do período, limitado ao caixa.
 * Nunca deixa o caixa negativo; o que não coube vira atraso.
 */
export function payOverhead(money: number, arrears: number, due: number): { paid: number; arrears: number } {
  const owed = arrears + due;
  const paid = Math.min(Math.max(0, money), owed);
  return { paid, arrears: owed - paid };
}

/** Duração de pesquisa com bônus de P&D (bp = 1500 reduz 15%). Mínimo de 1 segundo. */
export function reducedDuration(seconds: number, bonusBp: number): number {
  return Math.max(1, Math.ceil((seconds * (10000 - bonusBp)) / 10000));
}
