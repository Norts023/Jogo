import { describe, expect, it } from 'vitest';
import { feeOn, reaisToCents, transportFor } from './market';

describe('regras de apresentação do mercado', () => {
  it('converte reais digitados em centavos', () => {
    expect(reaisToCents('4,50')).toBe(450);
    expect(reaisToCents('4.5')).toBe(450);
    expect(reaisToCents('1.250,75')).toBe(125075);
    expect(reaisToCents('abc')).toBe(0);
    expect(reaisToCents('-3')).toBe(0);
  });

  it('transporte e taxa espelham o servidor', () => {
    expect(transportFor(250)).toBe(3);
    expect(transportFor(100)).toBe(1);
    expect(feeOn(40000)).toBe(1200);
  });
});
