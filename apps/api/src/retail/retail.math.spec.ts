import { RetailParams, potentialPerHour, priceFactor, saturationFactor, settleRetail } from './retail.math';

const base: RetailParams = {
  unitsPerDayPerLevel: 200,
  level: 1,
  priceCents: 1000,
  referencePriceCents: 1000,
  elasticity: 2,
  priceFactorMax: 5,
  saturationRef: 5000,
  halfLifeHours: 72,
  maxHours: 720,
};

describe('varejo: fatores', () => {
  it('preço igual à referência tem fator 1', () => {
    expect(priceFactor(1000, 1000, 2, 5)).toBe(1);
  });

  it('preço baixo é limitado pelo teto', () => {
    expect(priceFactor(100, 1000, 2, 5)).toBe(5); // (10)^2 = 100, cai para 5
  });

  it('preço acima da referência reduz o fator com elasticidade', () => {
    expect(priceFactor(2000, 1000, 2, 5)).toBeCloseTo(0.25);
  });

  it('saturação zero não reduz o potencial; saturação igual à referência reduz à metade', () => {
    expect(saturationFactor(0, 5000)).toBe(1);
    expect(saturationFactor(5000, 5000)).toBe(0.5);
  });

  it('potencial por hora segue demanda × nível / 24', () => {
    expect(potentialPerHour(base, 0)).toBeCloseTo(200 / 24);
    expect(potentialPerHour({ ...base, level: 4 }, 0)).toBeCloseTo((200 * 4) / 24);
  });
});

describe('varejo: liquidação', () => {
  it('não vende sem prateleira e a saturação só decai', () => {
    const r = settleRetail(base, { shelf: 0, saturation: 1000, carry: 0 }, 24);
    expect(r.sold).toBe(0);
    expect(r.revenueCents).toBe(0);
    expect(r.saturation).toBeCloseTo(1000 * Math.pow(0.5, 24 / 72));
  });

  it('nunca vende mais que a prateleira e conserva as unidades', () => {
    const r = settleRetail(base, { shelf: 50, saturation: 0, carry: 0 }, 100);
    expect(r.sold).toBe(50);
    expect(r.shelf).toBe(0);
    expect(r.revenueCents).toBe(50 * 1000);
  });

  it('receita é unidades vendidas vezes o preço, em inteiros', () => {
    const r = settleRetail({ ...base, priceCents: 777 }, { shelf: 1000, saturation: 0, carry: 0 }, 10);
    expect(Number.isInteger(r.revenueCents)).toBe(true);
    expect(r.revenueCents).toBe(r.sold * 777);
  });

  it('preço mais alto vende menos no mesmo período', () => {
    const barato = settleRetail({ ...base, priceCents: 1000 }, { shelf: 100000, saturation: 0, carry: 0 }, 48);
    const caro = settleRetail({ ...base, priceCents: 3000 }, { shelf: 100000, saturation: 0, carry: 0 }, 48);
    expect(caro.sold).toBeLessThan(barato.sold);
  });

  it('vendas repetidas elevam a saturação e reduzem o ritmo seguinte', () => {
    const cedo = settleRetail(base, { shelf: 100000, saturation: 0, carry: 0 }, 24);
    expect(cedo.saturation).toBeGreaterThan(0);
    const tarde = settleRetail(base, { shelf: 100000, saturation: 20000, carry: 0 }, 24);
    expect(tarde.sold).toBeLessThan(cedo.sold);
  });

  it('é aditiva: 10 horas de uma vez igualam 4 horas seguidas de 6', () => {
    const inicial = { shelf: 100000, saturation: 300, carry: 0 };
    const direto = settleRetail(base, inicial, 10);
    const meia = settleRetail(base, inicial, 4);
    const resto = settleRetail(base, meia, 6);
    expect(resto.shelf).toBe(direto.shelf);
    expect(meia.sold + resto.sold).toBe(direto.sold);
    expect(resto.saturation).toBeCloseTo(direto.saturation, 6);
    expect(resto.carry).toBeCloseTo(direto.carry, 6);
  });

  it('horas além do limite não vendem, mas a saturação decai por elas', () => {
    const r = settleRetail(base, { shelf: 100000, saturation: 10000, carry: 0 }, 1000);
    const limitado = settleRetail(base, { shelf: 100000, saturation: 10000, carry: 0 }, 720);
    // Saturação decai antes das 720 horas simuladas, então vende no mínimo tanto quanto o limite.
    expect(r.sold).toBeGreaterThanOrEqual(limitado.sold);
    expect(r.saturation).toBeLessThan(limitado.saturation);
  });
});
