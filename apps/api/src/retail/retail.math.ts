import type { VarejoConfig } from '../config/balance';

/**
 * Regras puras do varejo NPC (sem I/O). Dinheiro em centavos inteiros.
 *
 * Por loja e recurso, simulado em passos de 1 hora:
 *   potencial/h = demanda_por_dia_por_nivel × nível / 24 × f(preço) × h(saturação)
 *   f(preço)     = min(teto, (referência / preço)^elasticidade)  — preço alto vende menos, baixo tem teto
 *   h(saturação) = 1 / (1 + saturação / referência)              — vender sem parar cansa o bairro
 *   saturação   += unidades vendidas; decai pela meia-vida a cada hora.
 */

export interface RetailParams {
  unitsPerDayPerLevel: number;
  level: number;
  priceCents: number;
  referencePriceCents: number;
  elasticity: number;
  priceFactorMax: number;
  saturationRef: number;
  halfLifeHours: number;
  maxHours: number;
  bonusBp?: number; // bônus do diretor comercial (1000 = +10% no potencial)
}

export interface ShelfState {
  shelf: number;
  saturation: number;
  carry: number; // fração de unidade ainda não vendida (acumula entre horas e liquidações)
}

export interface SimResult extends ShelfState {
  sold: number;
  revenueCents: number;
}

export function priceFactor(priceCents: number, referenceCents: number, elasticity: number, max: number): number {
  return Math.min(max, Math.pow(referenceCents / priceCents, elasticity));
}

export function saturationFactor(saturation: number, saturationRef: number): number {
  return 1 / (1 + saturation / saturationRef);
}

/** Unidades que a loja conseguiria vender por hora, sem considerar o estoque da prateleira. */
export function potentialPerHour(p: RetailParams, saturation: number): number {
  const pf = priceFactor(p.priceCents, p.referencePriceCents, p.elasticity, p.priceFactorMax);
  const bonus = (10000 + (p.bonusBp ?? 0)) / 10000;
  return ((p.unitsPerDayPerLevel * p.level) / 24) * pf * saturationFactor(saturation, p.saturationRef) * bonus;
}

/**
 * Avança a loja `elapsedHours` horas inteiras.
 * Horas além de `maxHours` não vendem (demanda perdida), mas a saturação decai por elas.
 * Determinístico e aditivo: liquidar 10h de uma vez equivale a liquidar 4h e depois 6h.
 */
export function settleRetail(p: RetailParams, state: ShelfState, elapsedHours: number): SimResult {
  const decay = Math.pow(0.5, 1 / p.halfLifeHours);
  const skipped = Math.max(0, elapsedHours - p.maxHours);
  const steps = Math.min(elapsedHours, p.maxHours);

  let { shelf, saturation, carry } = state;
  saturation *= Math.pow(decay, skipped);

  let sold = 0;
  let revenueCents = 0;
  for (let h = 0; h < steps; h++) {
    if (shelf > 0) {
      carry += potentialPerHour(p, saturation);
      const units = Math.min(Math.floor(carry), shelf);
      carry -= units;
      shelf -= units;
      sold += units;
      revenueCents += units * p.priceCents;
      saturation += units;
      if (shelf === 0) carry = 0; // sem prateleira não há demanda acumulada para o próximo estoque
    }
    saturation *= decay;
  }
  return { shelf, saturation, carry, sold, revenueCents };
}

/** Monta os parâmetros da simulação a partir de uma linha da prateleira e da configuração. */
export function buildRetailParams(
  row: { unitsPerDayPerLevel: number; level: number; priceCents: number; referencePriceCents: number; bonusBp?: number },
  cfg: VarejoConfig,
): RetailParams {
  return {
    unitsPerDayPerLevel: row.unitsPerDayPerLevel,
    level: row.level,
    priceCents: row.priceCents,
    referencePriceCents: row.referencePriceCents,
    elasticity: cfg.expoenteElasticidade,
    priceFactorMax: cfg.fatorPrecoMaximo,
    saturationRef: cfg.saturacaoReferencia,
    halfLifeHours: cfg.meiaVidaSaturacaoHoras,
    maxHours: cfg.horasMaximasPorLiquidacao,
    bonusBp: row.bonusBp ?? 0,
  };
}
