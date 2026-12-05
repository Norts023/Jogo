const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** Converte centavos (inteiro) em texto monetário. Nunca use float para dinheiro. */
export function formatMoney(cents: number): string {
  return brl.format(cents / 100);
}
