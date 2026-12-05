import { describe, expect, it } from 'vitest';
import { formatDuration, formatMoney } from './format';

describe('formatMoney', () => {
  it('formata centavos como BRL', () => {
    expect(formatMoney(5000000)).toBe('R$ 50.000,00');
    expect(formatMoney(199)).toBe('R$ 1,99');
    expect(formatMoney(0)).toBe('R$ 0,00');
  });
});

describe('formatDuration', () => {
  it('formata segundos em horas, minutos e segundos', () => {
    expect(formatDuration(45)).toBe('45s');
    expect(formatDuration(543)).toBe('9min 03s');
    expect(formatDuration(7500)).toBe('2h 05min');
    expect(formatDuration(-5)).toBe('0s');
  });
});
