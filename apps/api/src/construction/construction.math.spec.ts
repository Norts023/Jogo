import {
  buildCost,
  demolitionRefund,
  maxLandSlots,
  nextLandSlotPrice,
  upgradeCost,
  TerrenoBalance,
  PrediosTipo,
} from './construction.math';

const terrenos: TerrenoBalance = {
  slotsIniciais: 4,
  slotsExtrasPorNivel: 2,
  precoExtraCents: 1_000_000,
  precoCrescimentoPorSlot: 1.5,
};

const fabrica: PrediosTipo = {
  base_cost_cents: 5_000_000,
  cost_tijolos: 60,
  cost_tabuas: 40,
  cost_concreto: 50,
  build_seconds: 2700,
};

describe('terrenos', () => {
  it('máximo de terrenos cresce 2 por nível a partir do nível 1', () => {
    expect(maxLandSlots(terrenos, 1)).toBe(4);
    expect(maxLandSlots(terrenos, 2)).toBe(6);
    expect(maxLandSlots(terrenos, 5)).toBe(12);
  });

  it('preço do terreno extra cresce geometricamente e arredonda', () => {
    expect(nextLandSlotPrice(terrenos, 4)).toBe(1_000_000);
    expect(nextLandSlotPrice(terrenos, 5)).toBe(1_500_000);
    expect(nextLandSlotPrice(terrenos, 6)).toBe(2_250_000);
    expect(Number.isInteger(nextLandSlotPrice(terrenos, 7))).toBe(true);
  });
});

describe('custos de construção', () => {
  it('construir usa o custo base do tipo', () => {
    expect(buildCost(fabrica)).toEqual({
      moneyCents: 5_000_000,
      materials: { tijolos: 60, tabuas: 40, concreto: 50 },
      seconds: 2700,
    });
  });

  it('upgrade escala com o nível atual (1->2 = 1x, 2->3 = 2x)', () => {
    expect(upgradeCost(fabrica, 1, 1).moneyCents).toBe(5_000_000);
    expect(upgradeCost(fabrica, 2, 1).moneyCents).toBe(10_000_000);
    expect(upgradeCost(fabrica, 2, 1).materials.tijolos).toBe(120);
    expect(upgradeCost(fabrica, 2, 1).seconds).toBe(5400);
  });

  it('fator de balanceamento altera o upgrade', () => {
    expect(upgradeCost(fabrica, 1, 1.5).moneyCents).toBe(7_500_000);
  });
});

describe('reembolso de demolição', () => {
  it('devolve o percentual do investido, arredondando para baixo', () => {
    expect(demolitionRefund(5_000_000, 50)).toBe(2_500_000);
    expect(demolitionRefund(101, 50)).toBe(50);
    expect(demolitionRefund(0, 50)).toBe(0);
  });
});
