import { affordableUnits, priceBounds, tradeFee, transportNeeded, transportRefund } from './market.math';

describe('regras do mercado', () => {
  it('faixa de preço é % do preço de referência, sem zerar', () => {
    expect(priceBounds(400, 10, 1000)).toEqual({ min: 40, max: 4000 });
    expect(priceBounds(10, 10, 1000)).toEqual({ min: 1, max: 100 });
  });

  it('transporte é proporcional ao volume, arredondando para cima', () => {
    expect(transportNeeded(100, 100)).toBe(1);
    expect(transportNeeded(101, 100)).toBe(2);
    expect(transportNeeded(1, 100)).toBe(1);
  });

  it('taxa de 3% arredonda para baixo', () => {
    expect(tradeFee(10000, 300)).toBe(300);
    expect(tradeFee(999, 300)).toBe(29);
    expect(tradeFee(0, 300)).toBe(0);
  });

  it('transporte devolvido = reservado − necessário para o vendido', () => {
    expect(transportRefund(3, 100, 100)).toBe(2); // vendeu 100 de 300 → precisou de 1
    expect(transportRefund(3, 300, 100)).toBe(0);
    expect(transportRefund(3, 0, 100)).toBe(3); // cancelou sem vender
  });

  it('compra limita-se ao caixa', () => {
    expect(affordableUnits(1000, 300, 10)).toBe(3);
    expect(affordableUnits(1000, 300, 2)).toBe(2);
    expect(affordableUnits(100, 300, 5)).toBe(0);
  });
});
