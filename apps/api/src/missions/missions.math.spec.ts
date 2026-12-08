import { minNextBid, missionStatus } from './missions.math';

describe('missões: situação', () => {
  it('sem aceitar é disponível, mesmo com progresso', () => {
    expect(missionStatus(false, false, 999, 1)).toBe('disponivel');
  });

  it('aceita abaixo da meta, concluída na meta, recebida depois do resgate', () => {
    expect(missionStatus(true, false, 4, 5)).toBe('aceita');
    expect(missionStatus(true, false, 5, 5)).toBe('concluida');
    expect(missionStatus(true, true, 5, 5)).toBe('recebida');
  });
});

describe('leilão: lance mínimo', () => {
  it('sem lances, o mínimo é o preço inicial', () => {
    expect(minNextBid(100000, false, 500)).toBe(100000);
  });

  it('com lances, sobe 5% arredondado para cima', () => {
    expect(minNextBid(100000, true, 500)).toBe(105000);
    expect(minNextBid(101, true, 500)).toBe(101 + 6); // ceil(5,05) = 6
  });

  it('o incremento mínimo nunca é zero', () => {
    expect(minNextBid(1, true, 1)).toBe(2);
  });
});
