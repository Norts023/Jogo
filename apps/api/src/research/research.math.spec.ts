import { ProjetoPesquisa, qualityMultiplierBp, researchState } from './research.math';

const basico: ProjetoPesquisa = { slug: 'controle-basico', requiresSlug: null, labLevelMin: 1, costCents: 2000000 };
const avancado: ProjetoPesquisa = { slug: 'controle-avancado', requiresSlug: 'controle-basico', labLevelMin: 2, costCents: 10000000 };

describe('pesquisa: estado do projeto', () => {
  it('projeto sem pré-requisito, laboratório e caixa suficientes está disponível', () => {
    expect(researchState(basico, new Set(), null, 1, 5000000)).toEqual({ status: 'disponivel', reason: null });
  });

  it('projeto concluído aparece como concluído, mesmo sem laboratório ou caixa', () => {
    expect(researchState(avancado, new Set(['controle-avancado']), null, 0, 0).status).toBe('concluido');
  });

  it('projeto em andamento aparece como ativo', () => {
    expect(researchState(basico, new Set(), 'controle-basico', 1, 0).status).toBe('ativo');
  });

  it('outra pesquisa em andamento bloqueia', () => {
    const e = researchState(basico, new Set(), 'controle-avancado', 5, 9e9);
    expect(e.status).toBe('bloqueado');
    expect(e.reason).toMatch(/andamento/);
  });

  it('pré-requisito não concluído bloqueia, com o nome do pré-requisito', () => {
    const e = researchState(avancado, new Set(), null, 5, 9e9);
    expect(e).toEqual({ status: 'bloqueado', reason: 'Conclua antes: controle-basico' });
  });

  it('laboratório de nível baixo bloqueia', () => {
    const e = researchState(avancado, new Set(['controle-basico']), null, 1, 9e9);
    expect(e.status).toBe('bloqueado');
    expect(e.reason).toMatch(/nível 2/);
  });

  it('caixa insuficiente deixa o projeto disponível, mas com aviso', () => {
    expect(researchState(basico, new Set(), null, 1, 1999999)).toEqual({ status: 'disponivel', reason: 'Caixa insuficiente agora' });
  });
});

describe('qualidade: multiplicador de preço', () => {
  it('Q0 não altera; cada nível soma o bp configurado', () => {
    expect(qualityMultiplierBp(0, 1000)).toBe(10000);
    expect(qualityMultiplierBp(3, 1000)).toBe(13000);
  });
});
