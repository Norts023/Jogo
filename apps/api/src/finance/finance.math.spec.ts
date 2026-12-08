import { collectPeriod, installmentAt, loanTerms, ratingFor, EstadoEmprestimo } from './finance.math';

describe('crédito: rating', () => {
  it('sem histórico é C; quitado com algum atraso é B; dois quitados limpos é A', () => {
    expect(ratingFor({ paidClean: 0, paidTotal: 0, defaults: 0 })).toBe('C');
    expect(ratingFor({ paidClean: 0, paidTotal: 1, defaults: 0 })).toBe('B');
    expect(ratingFor({ paidClean: 2, paidTotal: 2, defaults: 0 })).toBe('A');
  });

  it('uma inadimplência é D; duas ou mais é E', () => {
    expect(ratingFor({ paidClean: 5, paidTotal: 5, defaults: 1 })).toBe('D');
    expect(ratingFor({ paidClean: 0, paidTotal: 0, defaults: 2 })).toBe('E');
  });
});

describe('crédito: termos', () => {
  it('juros simples por parcela e última parcela fecha o total', () => {
    const t = loanTerms(1_000_000, 200, 12); // 2% por parcela × 12
    expect(t.total).toBe(1_240_000);
    expect(t.installment).toBe(103_334);
    expect(t.last).toBe(103_326);
    expect(installmentAt(t, 0)).toBe(103_334);
    expect(installmentAt(t, 11)).toBe(103_326);
    expect(t.installment * 11 + t.last).toBe(t.total);
  });
});

describe('crédito: cobrança por período', () => {
  const t = loanTerms(1_000_000, 200, 3); // juros 60.000: total 1.060.000, parcela 353.334, última 353.332
  const inicial: EstadoEmprestimo = {
    balance: t.total,
    overdue: 0,
    scheduled: 0,
    missed: 0,
    defaulted: false,
    everMissed: false,
    status: 'ativo',
  };

  it('com caixa, paga a parcela do período e não atrasa', () => {
    const r = collectPeriod(inicial, t, 1_000_000, 3);
    expect(r.paid).toBe(353_334);
    expect(r.state).toMatchObject({ balance: t.total - 353_334, overdue: 0, scheduled: 1, missed: 0, everMissed: false });
  });

  it('sem caixa, o vencido acumula e três períodos seguidos viram inadimplência definitiva', () => {
    let s = inicial;
    for (let i = 0; i < 2; i++) s = collectPeriod(s, t, 0, 3).state;
    expect(s).toMatchObject({ missed: 2, defaulted: false, everMissed: true });
    s = collectPeriod(s, t, 0, 3).state;
    expect(s).toMatchObject({ missed: 3, defaulted: true });
    expect(s.overdue).toBe(s.balance); // com todas as parcelas vencidas, vencido = saldo
    // Depois que o caixa volta, paga o vencido e a inadimplência continua registrada.
    const r = collectPeriod(s, t, 10_000_000, 3);
    expect(r.state.defaulted).toBe(true);
    expect(r.state.status).toBe('quitado');
    expect(r.state.balance).toBe(0);
  });

  it('pagamento parcial reduz o vencido e conta o atraso; a soma das parcelas fecha o total', () => {
    const a = collectPeriod(inicial, t, 100_000, 3); // paga 100 mil de 353.334
    expect(a.state.overdue).toBe(253_334);
    expect(a.state.missed).toBe(1);
    let s = a.state;
    let total = a.paid;
    for (let i = 0; i < 4; i++) {
      const r = collectPeriod(s, t, 10_000_000, 3);
      total += r.paid;
      s = r.state;
    }
    expect(s.status).toBe('quitado');
    expect(total).toBe(t.total);
  });
});
