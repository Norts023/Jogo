/**
 * Regras puras de crédito (sem I/O). Dinheiro em centavos inteiros.
 *   - Juros simples por parcela: total = principal + principal × taxaBp × parcelas / 10000.
 *   - Parcela = ceil(total / parcelas); a última parcela fecha o total exato.
 *   - Cada período vencido acumula a parcela no "vencido" e tenta pagar com o caixa.
 */

export type Rating = 'A' | 'B' | 'C' | 'D' | 'E';

export interface HistoricoCredito {
  paidClean: number; // quitados sem nenhum atraso
  paidTotal: number; // quitados, com ou sem atraso
  defaults: number; // já foram inadimplentes
}

/** Rating derivado do histórico. Sem histórico é C. Duas inadimplências bloqueiam o crédito (E). */
export function ratingFor(h: HistoricoCredito): Rating {
  if (h.defaults >= 2) return 'E';
  if (h.defaults === 1) return 'D';
  if (h.paidClean >= 2) return 'A';
  if (h.paidTotal >= 1) return 'B';
  return 'C';
}

export interface Termos {
  total: number;
  installment: number;
  last: number;
  installments: number;
}

export function loanTerms(principal: number, rateBp: number, installments: number): Termos {
  const interest = Math.floor((principal * rateBp * installments) / 10000);
  const total = principal + interest;
  const installment = Math.ceil(total / installments);
  const last = total - installment * (installments - 1);
  return { total, installment, last, installments };
}

/** Valor da parcela de índice k (0 a n-1). */
export function installmentAt(t: Termos, k: number): number {
  return k === t.installments - 1 ? t.last : t.installment;
}

export interface EstadoEmprestimo {
  balance: number;
  overdue: number;
  scheduled: number;
  missed: number;
  defaulted: boolean;
  everMissed: boolean;
  status: 'ativo' | 'quitado';
}

/**
 * Um período de cobrança: vence a próxima parcela (se houver), paga o vencido com o caixa disponível
 * e atualiza atrasos. Três períodos seguidos com vencido viram inadimplência, que é definitiva.
 */
export function collectPeriod(
  s: EstadoEmprestimo,
  t: Termos,
  money: number,
  periodosParaInadimplencia: number,
): { state: EstadoEmprestimo; paid: number } {
  const st: EstadoEmprestimo = { ...s };
  if (st.scheduled < t.installments) {
    st.overdue += installmentAt(t, st.scheduled);
    st.scheduled += 1;
  }
  const paid = Math.min(Math.max(0, money), st.overdue);
  st.overdue -= paid;
  st.balance -= paid;
  if (st.overdue > 0) {
    st.missed += 1;
    st.everMissed = true;
    if (st.missed >= periodosParaInadimplencia) st.defaulted = true;
  } else {
    st.missed = 0;
  }
  if (st.balance === 0) st.status = 'quitado';
  return { state: st, paid };
}
