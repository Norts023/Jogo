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
}

export interface CotacaoProducao {
  hours: number;
  seconds: number;
  salaryCents: number;
  inputs: { slug: string; need: number; unitPriceCents: number; costCents: number }[];
  inputCostCents: number;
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
  const perHour = p.ratePerHourPerLevel * p.level * abundanceFactor;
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

  return { hours, seconds, salaryCents, inputs, inputCostCents, totalCents: salaryCents + inputCostCents };
}
