import { ProducaoBloqueadaError, ProducaoCalc, quoteProduction } from './production.math';

const base: ProducaoCalc = {
  quantity: 1200,
  ratePerHourPerLevel: 120,
  level: 1,
  hasAbundance: true,
  abundancePct: 100,
  salaryPerHourCents: 1200,
  inputs: [],
  quality: 0,
  maxQuality: 0,
  custoInsumosEmCaixa: true,
};

describe('quoteProduction', () => {
  it('tempo = quantidade / (taxa × nível × abundância) e salário proporcional ao tempo', () => {
    const q = quoteProduction(base);
    expect(q.hours).toBe(10);
    expect(q.seconds).toBe(36000);
    expect(q.salaryCents).toBe(12000);
    expect(q.totalCents).toBe(12000);
  });

  it('nível maior produz mais rápido', () => {
    expect(quoteProduction({ ...base, level: 2 }).hours).toBe(5);
  });

  it('abundância menor deixa a mina mais lenta (50% dobra o tempo)', () => {
    expect(quoteProduction({ ...base, abundancePct: 50 }).hours).toBe(20);
  });

  it('prédio sem abundância ignora o fator de abundância', () => {
    expect(quoteProduction({ ...base, hasAbundance: false, abundancePct: 3 }).hours).toBe(10);
  });

  it('insumos = ceil(quantidade × qtd_por_unidade) a preço de referência', () => {
    const q = quoteProduction({
      ...base,
      quantity: 100,
      ratePerHourPerLevel: 100,
      salaryPerHourCents: 1500,
      inputs: [
        { slug: 'agua', qtyPerUnit: 1, unitPriceCents: 10 },
        { slug: 'energia', qtyPerUnit: 1.5, unitPriceCents: 20 },
      ],
    });
    expect(q.inputs).toEqual([
      { slug: 'agua', need: 100, unitPriceCents: 10, costCents: 1000 },
      { slug: 'energia', need: 150, unitPriceCents: 20, costCents: 3000 },
    ]);
    expect(q.inputCostCents).toBe(4000);
    expect(q.salaryCents).toBe(1500);
    expect(q.totalCents).toBe(5500);
  });

  it('com custoInsumosEmCaixa=false, insumos são consumidos mas não cobrados', () => {
    const q = quoteProduction({
      ...base,
      custoInsumosEmCaixa: false,
      inputs: [{ slug: 'agua', qtyPerUnit: 1, unitPriceCents: 10 }],
    });
    expect(q.inputCostCents).toBe(0);
    expect(q.inputs[0].need).toBe(1200);
  });

  it('qualidade acima do limite de pesquisa é bloqueada', () => {
    expect(() => quoteProduction({ ...base, quality: 3 })).toThrow(ProducaoBloqueadaError);
    expect(() => quoteProduction({ ...base, quality: 3, maxQuality: 5 })).not.toThrow();
  });

  it('jazida esgotada e taxa zero são bloqueadas', () => {
    expect(() => quoteProduction({ ...base, abundancePct: 0 })).toThrow('Jazida esgotada');
    expect(() => quoteProduction({ ...base, ratePerHourPerLevel: 0 })).toThrow(ProducaoBloqueadaError);
  });

  it('tempo mínimo de 1 segundo', () => {
    expect(quoteProduction({ ...base, quantity: 1 }).seconds).toBeGreaterThanOrEqual(1);
  });
});

describe('produção: sobretaxa por qualidade', () => {
  it('sem qualidade ou sem taxa configurada, não há sobretaxa', () => {
    const q = quoteProduction({ ...base, maxQuality: 12, quality: 0, qualityCostBpPerLevel: 1000 });
    expect(q.qualityCents).toBe(0);
    expect(quoteProduction({ ...base, maxQuality: 12, quality: 3 }).qualityCents).toBe(0);
  });

  it('Q3 com 10% por nível soma 30% do custo base, sem mudar o tempo', () => {
    const sem = quoteProduction({ ...base, maxQuality: 12 });
    const com = quoteProduction({ ...base, maxQuality: 12, quality: 3, qualityCostBpPerLevel: 1000 });
    const base0 = sem.salaryCents + sem.inputCostCents;
    expect(com.qualityCents).toBe(Math.round((base0 * 3 * 1000) / 10000));
    expect(com.totalCents).toBe(base0 + com.qualityCents);
    expect(com.seconds).toBe(sem.seconds);
  });
});
