/**
 * Cálculos puros de terrenos e construção. Sem I/O, para testes unitários diretos.
 * Todos os valores monetários são centavos inteiros (arredondados com Math.round/floor).
 */

export interface TerrenoBalance {
  slotsIniciais: number;
  slotsExtrasPorNivel: number;
  precoExtraCents: number;
  precoCrescimentoPorSlot: number;
}

/** Máximo de terrenos liberados para o nível da empresa. */
export function maxLandSlots(t: TerrenoBalance, companyLevel: number): number {
  return t.slotsIniciais + t.slotsExtrasPorNivel * Math.max(0, companyLevel - 1);
}

/**
 * Preço do próximo terreno. `slotsOwned` é quantos terrenos a empresa já tem.
 * Cada extra custa `precoCrescimentoPorSlot` vezes o anterior.
 */
export function nextLandSlotPrice(t: TerrenoBalance, slotsOwned: number): number {
  const extraIndex = Math.max(0, slotsOwned - t.slotsIniciais);
  return Math.round(t.precoExtraCents * Math.pow(t.precoCrescimentoPorSlot, extraIndex));
}

export interface PrediosTipo {
  base_cost_cents: number;
  cost_tijolos: number;
  cost_tabuas: number;
  cost_concreto: number;
  build_seconds: number;
}

export interface CustoObra {
  moneyCents: number;
  materials: { tijolos: number; tabuas: number; concreto: number };
  seconds: number;
}

/** Custo de construir do nível 0 para o nível 1. */
export function buildCost(tipo: PrediosTipo): CustoObra {
  return {
    moneyCents: tipo.base_cost_cents,
    materials: { tijolos: tipo.cost_tijolos, tabuas: tipo.cost_tabuas, concreto: tipo.cost_concreto },
    seconds: tipo.build_seconds,
  };
}

/**
 * Custo do upgrade do nível `fromLevel` para `fromLevel + 1`.
 * Multiplicador = fromLevel * fator. Ex.: 1->2 custa 1x o base; 2->3 custa 2x.
 */
export function upgradeCost(tipo: PrediosTipo, fromLevel: number, fator: number): CustoObra {
  const m = fromLevel * fator;
  return {
    moneyCents: Math.round(tipo.base_cost_cents * m),
    materials: {
      tijolos: Math.round(tipo.cost_tijolos * m),
      tabuas: Math.round(tipo.cost_tabuas * m),
      concreto: Math.round(tipo.cost_concreto * m),
    },
    seconds: Math.round(tipo.build_seconds * m),
  };
}

/** Reembolso de demolição: percentual do total investido em dinheiro (arredondado para baixo). */
export function demolitionRefund(investidoCents: number, percentual: number): number {
  return Math.floor((investidoCents * percentual) / 100);
}
