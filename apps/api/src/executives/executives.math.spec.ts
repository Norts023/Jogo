import { accrueOverhead, payOverhead, reducedDuration } from './executives.math';

describe('overhead: acumulação', () => {
  it('uma hora a 2000 centavos/h cobra exatamente 2000', () => {
    expect(accrueOverhead(2000 * 3600, 0)).toEqual({ due: 2000, carry: 0 });
  });

  it('frações de centavo acumulam no carry e viram centavo na liquidação seguinte', () => {
    // 1 segundo a 1000 centavos/h = 0,2777 centavo
    const a = accrueOverhead(1000, 0);
    expect(a.due).toBe(0);
    expect(a.carry).toBeCloseTo(0.277778, 5);
    const b = accrueOverhead(1000 * 3, a.carry);
    expect(b.due).toBe(1);
  });

  it('dividir o intervalo não muda o total cobrado', () => {
    const inteiro = accrueOverhead(2500 * 7200 + 1234, 0.5);
    const p1 = accrueOverhead(2500 * 3000 + 500, 0.5);
    const p2 = accrueOverhead(2500 * 4200 + 734, p1.carry);
    expect(p1.due + p2.due).toBe(inteiro.due);
    expect(p2.carry).toBeCloseTo(inteiro.carry, 5);
  });
});

describe('overhead: pagamento', () => {
  it('paga tudo quando o caixa cobre atraso e cobrança', () => {
    expect(payOverhead(1000, 200, 300)).toEqual({ paid: 500, arrears: 0 });
  });

  it('caixa insuficiente paga o que dá e deixa o resto como atraso, sem caixa negativo', () => {
    expect(payOverhead(100, 200, 300)).toEqual({ paid: 100, arrears: 400 });
    expect(payOverhead(0, 0, 300)).toEqual({ paid: 0, arrears: 300 });
  });
});

describe('pesquisa: duração com bônus', () => {
  it('reduz pelo percentual e arredonda para cima', () => {
    expect(reducedDuration(3600, 1500)).toBe(3060);
    expect(reducedDuration(3600, 0)).toBe(3600);
  });

  it('nunca chega a zero', () => {
    expect(reducedDuration(1, 5000)).toBe(1);
  });
});
