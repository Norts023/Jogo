import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Parâmetros de balanceamento vindos de config/balance.json (valida o essencial ao carregar). */
export interface Balance {
  terrenos: {
    slotsIniciais: number;
    slotsExtrasPorNivel: number;
    precoExtraCents: number;
    precoCrescimentoPorSlot: number;
  };
  construcao: {
    maxNivelPredio: number;
    multiplicadorUpgradePorNivel: number;
    percentualReembolsoDemolicao: number;
  };
  producao: {
    loteMaximo: number;
    qualidadeMaximaSemPesquisa: number;
    custoInsumosEmCaixa: boolean;
    decaimentoAbundanciaPorDia: number;
  };
  mercado: {
    capacidadePorUnidadeTransporte: number;
    taxaTransacaoBp: number; // basis points: 300 = 3%
    precoMinimoPercentual: number; // % do preço de referência
    precoMaximoPercentual: number;
    loteMaximoOrdem: number;
  };
  varejo: VarejoConfig;
  pesquisa: PesquisaConfig;
  financas: FinancasConfig;
  leiloes: LeiloesConfig;
  kitInicial: Record<'tijolos' | 'tabuas' | 'concreto', number>;
}

/** Leilões entre jogadores. A taxa é a mesma do mercado (mercado.taxaTransacaoBp). */
export interface LeiloesConfig {
  duracaoMinimaHoras: number;
  duracaoMaximaHoras: number;
  quantidadeMaximaLote: number;
  incrementoMinimoLanceBp: number; // lance mínimo acima do atual, em basis points (500 = 5%)
}

/** Finanças: empréstimo bancário, cobrança por período, inadimplência e rating. */
export interface FinancasConfig {
  periodoParcelaHoras: number;
  parcelasMinimas: number;
  parcelasMaximas: number;
  valorMinimoEmprestimoCents: number;
  periodosAtrasoParaInadimplencia: number;
  limitePorRatingCents: Record<'A' | 'B' | 'C' | 'D' | 'E', number>;
  taxaJurosPorParcelaBp: Record<'A' | 'B' | 'C' | 'D', number>;
}

/** Qualidade: custos e preços em basis points por nível de qualidade (1000 = 10%). */
export interface PesquisaConfig {
  custoAdicionalPorNivelBp: number; // produção em Qn custa (1 + n × bp/10000) vezes o custo base
  premioPrecoPorNivelBp: number; // faixa de preço de venda sobe com a qualidade
}

/** Parâmetros do varejo NPC (ver retail.math.ts). */
export interface VarejoConfig {
  meiaVidaSaturacaoHoras: number; // saturação cai à metade nesse número de horas sem vendas
  saturacaoReferencia: number; // unidades vendidas que reduzem o potencial à metade
  fatorPrecoMaximo: number; // teto do fator de preço (preço muito baixo não multiplica sem limite)
  expoenteElasticidade: number; // quanto o preço acima/abaixo da referência pesa
  horasMaximasPorLiquidacao: number; // limite de horas simuladas de uma vez; o excedente só decai a saturação
  precoMinimoPercentual: number;
  precoMaximoPercentual: number;
  loteMaximoPrateleira: number;
}

let cached: Balance | undefined;

export function loadBalance(path = join(__dirname, '..', '..', 'config', 'balance.json')): Balance {
  if (cached) return cached;
  const data = JSON.parse(readFileSync(path, 'utf8')) as Balance;
  if (data.terrenos.slotsIniciais < 1) throw new Error('balance: slotsIniciais deve ser >= 1');
  if (data.construcao.percentualReembolsoDemolicao < 0 || data.construcao.percentualReembolsoDemolicao > 100) {
    throw new Error('balance: percentualReembolsoDemolicao fora de 0..100');
  }
  cached = data;
  return data;
}
