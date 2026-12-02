'use strict';

jest.mock('../db/transparencia-agregados-repo', () => ({
  getDespesaById: jest.fn(),
  getResumoRelacionados: jest.fn(),
  getResumoCategoriaAno: jest.fn(),
}));

jest.mock('../db/credores-repo', () => ({ credorTemPerfil: jest.fn() }));
jest.mock('../db/despesa-movimentos-repo', () => ({
  getExecucao: jest.fn(),
  listarMovimentos: jest.fn(),
}));

const repo = require('../db/transparencia-agregados-repo');
const { credorTemPerfil } = require('../db/credores-repo');
const movimentosRepo = require('../db/despesa-movimentos-repo');
const { getEmpenhoDossie } = require('./empenho-service');

const despesaBase = {
  id: 42,
  exercicio_orcamento: 2026,
  empenho: '02119-000',
  tipo: 'EO - Empenho Ordinário',
  data_empenho: '2026-06-25',
  data_liquidacao: '2026-06-25',
  data_pagamento: '2026-06-25',
  credor_nome: 'APAE',
  credor_cnpj: '01991246000135',
  valor: 220719.13,
  categoria_economica: '3.3.50.43.00 - SUBVENÇÕES SOCIAIS',
  unidade: '02.008.001 - FUNDO MUNICIPAL DE SAÚDE',
  funcao: '10 - SAÚDE',
  fonte_recurso: '1.621.000 - SUS ESTADUAL',
  historico: 'REPASSE À APAE',
  documento_id: 7,
  documento_titulo: 'Pregão 1/2026',
  documento_numero: '1/2026',
  finalidade: {
    classe: 'licitacao',
    rotulo: 'Licitação',
    confianca: 0.95,
    evidencias: [{ campo: 'documento_id', valor: '7', motivo: 'empenho vinculado a documento municipal' }],
  },
};

describe('empenho-service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    repo.getResumoRelacionados.mockReturnValue({ n: 2, valor_total: 50, exemplos: [] });
    repo.getResumoCategoriaAno.mockReturnValue({ n: 5, valor_total: 900, exemplos: [] });
    credorTemPerfil.mockReturnValue(true);
    movimentosRepo.getExecucao.mockReturnValue(null);
    movimentosRepo.listarMovimentos.mockReturnValue([]);
  });

  it('sem movimentos lidos, execucao é null', () => {
    repo.getDespesaById.mockReturnValue(despesaBase);
    expect(getEmpenhoDossie(42).execucao).toBeNull();
  });

  it('empenho estimativo sem datas no CSV usa os totais oficiais de execução', () => {
    // Arrange — caso 04350/2025: o CSV não traz pagamento de estimativo; o detalhe traz.
    repo.getDespesaById.mockReturnValue({
      ...despesaBase,
      tipo: 'EE',
      data_liquidacao: null,
      data_pagamento: null,
    });
    movimentosRepo.getExecucao.mockReturnValue({
      despesa_id: 42,
      valor_empenhado: 221280.17,
      valor_liquidado: 213549.93,
      valor_pago: 213549.93,
      ultima_liquidacao: '2025-12-11',
      ultimo_pagamento: '2025-12-17',
      atualizado_em: '2026-12-02 12:00:00',
    });
    movimentosRepo.listarMovimentos.mockReturnValue([{ ordem: 1, tipo: 'EE' }]);

    // Act
    const dossie = getEmpenhoDossie(42);

    // Assert — pago 213.549,93 de 221.280,17: pagamento parcial
    expect(dossie.empenho.status_pagamento).toBe('pago_parcial');
    expect(dossie.execucao).toEqual({
      empenhado: 221280.17,
      liquidado: 213549.93,
      pago: 213549.93,
      ultima_liquidacao: '2025-12-11',
      ultimo_pagamento: '2025-12-17',
      atualizado_em: '2026-12-02 12:00:00',
      movimentos: [{ ordem: 1, tipo: 'EE' }],
    });
  });

  it('pagamento abaixo do empenhado é pago_parcial, não pago', () => {
    repo.getDespesaById.mockReturnValue({ ...despesaBase, tipo: 'EG' });
    movimentosRepo.getExecucao.mockReturnValue({ valor_empenhado: 100000, valor_liquidado: 10000, valor_pago: 10000 });

    expect(getEmpenhoDossie(42).empenho.status_pagamento).toBe('pago_parcial');
  });

  it('execução sem totais oficiais não sobrepõe as datas do CSV', () => {
    repo.getDespesaById.mockReturnValue(despesaBase);
    movimentosRepo.getExecucao.mockReturnValue({ valor_empenhado: null, valor_liquidado: null, valor_pago: null });

    expect(getEmpenhoDossie(42).empenho.status_pagamento).toBe('pago');
  });

  it('execução sem pagamento nem liquidação mantém status empenhado', () => {
    repo.getDespesaById.mockReturnValue(despesaBase);
    movimentosRepo.getExecucao.mockReturnValue({ valor_empenhado: 52445.02, valor_liquidado: 0, valor_pago: 0 });

    expect(getEmpenhoDossie(42).empenho.status_pagamento).toBe('empenhado');
  });

  it('marca credor_tem_perfil (link do credor só aparece quando o perfil existe)', () => {
    repo.getDespesaById.mockReturnValue({ ...despesaBase, credor_chave: '01991246000135' });
    expect(getEmpenhoDossie(42).empenho.credor_tem_perfil).toBe(true);
    expect(credorTemPerfil).toHaveBeenCalledWith('01991246000135');

    credorTemPerfil.mockReturnValue(false);
    expect(getEmpenhoDossie(42).empenho.credor_tem_perfil).toBe(false);
  });

  it('sem chave de credor não consulta perfil e marca false', () => {
    repo.getDespesaById.mockReturnValue({ ...despesaBase, credor_chave: null, credor_cnpj: null });

    expect(getEmpenhoDossie(42).empenho.credor_tem_perfil).toBe(false);
    expect(credorTemPerfil).not.toHaveBeenCalled();
  });

  it('retorna null quando empenho não existe', () => {
    repo.getDespesaById.mockReturnValue(null);
    expect(getEmpenhoDossie(999)).toBeNull();
  });

  it('compõe categoria cidadã, portal e status de pagamento', () => {
    repo.getDespesaById.mockReturnValue(despesaBase);
    const dossie = getEmpenhoDossie(42);

    expect(dossie.empenho.categoria_cidada).toEqual({
      slug: 'subvencoes',
      rotulo: 'Subvenções a entidades',
      grupo: 'custeio',
    });
    expect(dossie.empenho.status_pagamento).toBe('pago');
    expect(dossie.empenho.finalidade).toBe(despesaBase.finalidade);
    expect(dossie.empenho.portal.especifico).toBe(true);
    expect(dossie.empenho.portal.url).toContain('ID8_DESP=02119000');
    expect(dossie.documento).toEqual({ id: 7, titulo: 'Pregão 1/2026', numero: '1/2026' });
  });

  it('status liquidado_nao_pago quando falta data_pagamento', () => {
    repo.getDespesaById.mockReturnValue({ ...despesaBase, data_pagamento: null });
    expect(getEmpenhoDossie(42).empenho.status_pagamento).toBe('liquidado_nao_pago');
  });

  it('status empenhado quando não liquidado nem pago', () => {
    repo.getDespesaById.mockReturnValue({
      ...despesaBase,
      data_liquidacao: null,
      data_pagamento: null,
    });
    expect(getEmpenhoDossie(42).empenho.status_pagamento).toBe('empenhado');
  });

  it('monta relacionados por credor e por categoria com exercício', () => {
    repo.getDespesaById.mockReturnValue(despesaBase);
    const dossie = getEmpenhoDossie(42);

    expect(repo.getResumoRelacionados).toHaveBeenCalledWith({
      credorCnpj: '01991246000135',
      exercicio: 2026,
      exceptId: 42,
    });
    expect(repo.getResumoCategoriaAno).toHaveBeenCalledWith({
      prefixos: expect.arrayContaining(['3.3.50']),
      exercicio: 2026,
      exceptId: 42,
    });
    expect(dossie.relacionados.mesmo_credor_ano).toMatchObject({ exercicio: 2026, n: 2, valor_total: 50 });
    expect(dossie.relacionados.mesma_categoria_ano).toMatchObject({
      exercicio: 2026,
      slug: 'subvencoes',
      n: 5,
      valor_total: 900,
    });
  });

  it('documento null quando sem vínculo; relacionados de credor null sem CNPJ', () => {
    repo.getDespesaById.mockReturnValue({
      ...despesaBase,
      documento_id: null,
      documento_titulo: null,
      documento_numero: null,
      credor_cnpj: null,
    });
    const dossie = getEmpenhoDossie(42);
    expect(dossie.documento).toBeNull();
    expect(dossie.relacionados.mesmo_credor_ano).toBeNull();
    expect(repo.getResumoRelacionados).not.toHaveBeenCalled();
  });
});
