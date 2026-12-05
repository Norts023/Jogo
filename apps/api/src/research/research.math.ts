/**
 * Regras puras de pesquisa e qualidade (sem I/O). Dinheiro em centavos inteiros.
 */

export interface ProjetoPesquisa {
  slug: string;
  requiresSlug: string | null;
  labLevelMin: number;
  costCents: number;
}

export type StatusPesquisa = 'concluido' | 'ativo' | 'disponivel' | 'bloqueado';

export interface EstadoPesquisa {
  status: StatusPesquisa;
  reason: string | null;
}

/**
 * Situação de um projeto para a empresa. A ordem das verificações define a mensagem:
 * concluído > pesquisa ativa em outro projeto > pré-requisito > laboratório > caixa.
 */
export function researchState(
  p: ProjetoPesquisa,
  completed: Set<string>,
  activeSlug: string | null,
  labLevel: number,
  moneyCents: number,
): EstadoPesquisa {
  if (completed.has(p.slug)) return { status: 'concluido', reason: null };
  if (activeSlug === p.slug) return { status: 'ativo', reason: null };
  if (activeSlug) return { status: 'bloqueado', reason: 'Outra pesquisa está em andamento' };
  if (p.requiresSlug && !completed.has(p.requiresSlug)) {
    return { status: 'bloqueado', reason: `Conclua antes: ${p.requiresSlug}` };
  }
  if (labLevel < p.labLevelMin) {
    return { status: 'bloqueado', reason: `Laboratório precisa estar no nível ${p.labLevelMin}` };
  }
  if (moneyCents < p.costCents) return { status: 'disponivel', reason: 'Caixa insuficiente agora' };
  return { status: 'disponivel', reason: null };
}

/** Multiplicador em basis points para um nível de qualidade: 10000 = sem efeito. */
export function qualityMultiplierBp(quality: number, bpPerLevel: number): number {
  return 10000 + quality * bpPerLevel;
}
