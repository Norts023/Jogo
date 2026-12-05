import { describe, expect, it } from 'vitest';
import { formatMoney } from './format';

describe('formatMoney', () => {
  it('formata centavos como BRL', () => {
    expect(formatMoney(5000000)).toBe('R$ 50.000,00');
    expect(formatMoney(199)).toBe('R$ 1,99');
    expect(formatMoney(0)).toBe('R$ 0,00');
  });
});
