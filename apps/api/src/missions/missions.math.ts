/**
 * Regras puras de missões e leilões (sem I/O). Dinheiro em centavos inteiros.
 */

export type StatusMissao = 'disponivel' | 'aceita' | 'concluida' | 'recebida';

/** Situação da missão para a empresa. Recebida é definitiva; concluída é progresso ≥ meta sem resgate ainda. */
export function missionStatus(accepted: boolean, claimed: boolean, progress: number, target: number): StatusMissao {
  if (!accepted) return 'disponivel';
  if (claimed) return 'recebida';
  if (progress >= target) return 'concluida';
  return 'aceita';
}

/** Menor lance válido. Sem lances, vale o preço inicial; com lances, sobe pelo incremento mínimo (ao menos 1 centavo). */
export function minNextBid(currentCents: number, hasBids: boolean, incrementBp: number): number {
  if (!hasBids) return currentCents;
  return currentCents + Math.max(1, Math.ceil((currentCents * incrementBp) / 10000));
}
