/**
 * Cálculo puro de produção (sem I/O). Fórmulas do prompt, seção 3.5:
 *   tempo = quantidade / (taxa_base × nível × abundância)
 *   custo = salário/hora × tempo + custo_insumos
 * Dinheiro em centavos inteiros. Insumos consumidos = ceil(quantidade × qtd_por_unidade).
 */

export interface InsumoCalc {
  slug: string;
  qtyPerUnit: number;
  unitPriceCents: number; // preço de referência NPC
}

export interface ProducaoCalc {
  quantity: number;
  ratePerHourPerLevel: number;
  level: number;
  hasAbundance: boolean;
  abundancePct: number; // 0..100
  salaryPerHourCents: number;
  inputs: InsumoCalc[];
  quality: number;
  maxQuality: number;
  custoInsumosEmCaixa: boolean;
  qualityCostBpPerLevel?: number; // sobretaxa por nível de qualidade, em basis points (padrão 0)
  productionBonusBp?: number; // bônus do diretor de operações: aumenta a taxa (padrão 0)
}

export interface CotacaoProducao {
  hours: number;
  seconds: number;
  salaryCents: number;
  inputs: { slug: string; need: number; unitPriceCents: number; costCents: number }[];
  inputCostCents: number;
  qualityCents: number;
  totalCents: number;
}

export class ProducaoBloqueadaError extends Error {}

export function quoteProduction(p: ProducaoCalc): CotacaoProducao {
  if (p.quality > p.maxQuality) {
    throw new ProducaoBloqueadaError(`Pesquisa insuficiente para a qualidade Q${p.quality}`);
  }
  const abundanceFactor = p.hasAbundance ? p.abundancePct / 100 : 1;
  if (p.hasAbundance && p.abundancePct <= 0) {
    throw new ProducaoBloqueadaError('Jazida esgotada');
  }
  const bonus = (10000 + (p.productionBonusBp ?? 0)) / 10000;
  const perHour = p.ratePerHourPerLevel * p.level * abundanceFactor * bonus;
  if (perHour <= 0) {
    throw new ProducaoBloqueadaError('Este prédio não tem taxa de produção para este recurso');
  }

  const hours = p.quantity / perHour;
  const seconds = Math.max(1, Math.ceil(hours * 3600));
  const salaryCents = Math.round(p.salaryPerHourCents * hours);

  const inputs = p.inputs.map((i) => {
    const need = Math.ceil(p.quantity * i.qtyPerUnit);
    return { slug: i.slug, need, unitPriceCents: i.unitPriceCents, costCents: need * i.unitPriceCents };
  });
  const inputCostCents = p.custoInsumosEmCaixa ? inputs.reduce((s, i) => s + i.costCents, 0) : 0;

  // Qualidade Qn custa (1 + n × bp/10000) vezes o custo base. Insumos seguem em Q0 (ver D-022).
  const baseCents = salaryCents + inputCostCents;
  const qualityCents = Math.round((baseCents * p.quality * (p.qualityCostBpPerLevel ?? 0)) / 10000);
  return { hours, seconds, salaryCents, inputs, inputCostCents, qualityCents, totalCents: baseCents + qualityCents };
}
