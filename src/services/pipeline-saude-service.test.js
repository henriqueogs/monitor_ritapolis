'use strict';

jest.mock('../db/pipeline-saude-repo', () => ({
  getUltimoResumoOk: jest.fn(),
  getUltimoErroResumo: jest.fn(),
  contarRecentesSemResumo: jest.fn(),
  getCampanhaHistorica: jest.fn(),
  listarArquivosGrandes: jest.fn().mockReturnValue([]),
  getConsumoHistorico: jest.fn().mockReturnValue([{ kind: 'summary', execucoes: 2, ms: 600000, docs: 2, erros: 1 }]),
}));
jest.mock('../ai/ai-daily-scheduler', () => ({ getStatus: jest.fn() }));
jest.mock('../pipeline/coordinator', () => ({ enabled: jest.fn(() => false), status: jest.fn() }));

const repo = require('../db/pipeline-saude-repo');
const scheduler = require('../ai/ai-daily-scheduler');
const { getSaudePipeline } = require('./pipeline-saude-service');

const AGORA = new Date('2026-09-25T12:00:00Z');

describe('pipeline-saude-service', () => {
  beforeEach(() => {
    repo.getUltimoResumoOk.mockReturnValue({
      em: '2026-08-27 09:00:00',
      provider: 'nvidia',
      modelo: 'm',
    });
    repo.getUltimoErroResumo.mockReturnValue({
      em: '2026-09-24 08:00:00',
      erro: '410 Gone: end of life (key=abc)',
    });
    repo.contarRecentesSemResumo.mockReturnValue({
      total: 14,
      semResumo: 14,
      semTexto: 2,
      maisAntigoSemResumo: '2026-08-31',
    });
    scheduler.getStatus.mockReturnValue({
      enabled: true,
      ultimo_ciclo: '2026-09-25T08:00:00Z',
      ultimo_resultado: { total_ok: 0, total_erro: 30 },
    });
    require('../pipeline/coordinator').enabled.mockReturnValue(false);
  });

  it('monta payload com alerta, janela de 30 dias e categoria do erro', () => {
    const s = getSaudePipeline({ agora: AGORA });

    expect(repo.contarRecentesSemResumo).toHaveBeenCalledWith({ desde: '2026-08-26' });
    expect(s.status).toBe('alerta');
    expect(s.motivos).toEqual(
      expect.arrayContaining(['sem_resumo_ok_24h', 'maioria_recentes_sem_resumo'])
    );
    expect(s.ia.ultimo_erro).toEqual({
      em: '2026-09-24 08:00:00',
      categoria: 'modelo_indisponivel',
    });
    expect(s.documentos_recentes).toMatchObject({
      janela_dias: 30,
      total_com_texto: 14,
      sem_resumo: 14,
    });
    expect(s.ia.scheduler.ultimo_ciclo).toBe('2026-09-25T08:00:00Z');
  });

  it('nunca expõe o texto cru do erro', () => {
    expect(JSON.stringify(getSaudePipeline({ agora: AGORA }))).not.toContain('key=abc');
  });
  it('historical backlog alone is not an overdue recent queue, but fresh work stalled 24h is', () => {
    const pipeline = require('../pipeline/coordinator');
    pipeline.enabled.mockReturnValue(true);
    const state = {
      counts: [],
      active: null,
      failures: [],
      safety: { paused: false },
      oldest_pending: '2026-09-01T00:00:00Z',
      oldest_pending_recent: null,
    };
    pipeline.status.mockReturnValue(state);
    repo.getUltimoResumoOk.mockReturnValue({ em: AGORA.toISOString() });
    repo.contarRecentesSemResumo.mockReturnValue({ total: 9, semResumo: 0, semTexto: 0 });
    expect(getSaudePipeline({ agora: AGORA }).motivos).not.toContain('fila_pendente_24h');
    state.oldest_pending_recent = '2026-09-01T00:00:00Z';
    expect(getSaudePipeline({ agora: AGORA }).motivos).toContain('fila_pendente_24h');
  });
  it('backup que falhou gera o motivo proprio backup_falhou, sem expor o erro cru', () => {
    const pipeline = require('../pipeline/coordinator');
    pipeline.enabled.mockReturnValue(true);
    pipeline.status.mockReturnValue({
      active: null,
      counts: [],
      oldest_pending: null,
      safety: { paused: false },
      failures: [{ id: 7, kind: 'backup', error: 'database or disk is full secret=xyz' }],
    });
    repo.contarRecentesSemResumo.mockReturnValue({ total: 9, semResumo: 0, semTexto: 4 });
    const result = getSaudePipeline({ agora: AGORA });
    expect(result.status).toBe('alerta');
    expect(result.motivos).toContain('backup_falhou');
    expect(JSON.stringify(result)).not.toContain('secret=xyz');
  });
  it('arquivo acima do limite de download vira aviso para processar localmente, sem alertar nem expor o erro', () => {
    const pipeline = require('../pipeline/coordinator');
    pipeline.enabled.mockReturnValue(true);
    pipeline.status.mockReturnValue({
      active: null, counts: [], oldest_pending: null, safety: { paused: false }, failures: [],
    });
    repo.contarRecentesSemResumo.mockReturnValue({ total: 9, semResumo: 0, semTexto: 4 });
    repo.listarArquivosGrandes.mockReturnValue([
      { url: 'https://site.gov.br/loa.pdf', reason: 'maxContentLength size of 52428800 exceeded secret=k', next_check_at: '2026-12-30T00:00:00Z' },
      { url: 'https://site.gov.br/outro.pdf', reason: 'HTTP 404', next_check_at: '2026-12-30T00:00:00Z' },
    ]);
    const result = getSaudePipeline({ agora: AGORA });
    expect(result.avisos).toContain('arquivos_grandes_processar_localmente');
    expect(result.motivos).not.toContain('arquivos_grandes_processar_localmente');
    expect(result.arquivos_grandes).toEqual([
      { url: 'https://site.gov.br/loa.pdf', revisao_ate: '2026-12-30T00:00:00Z' },
    ]);
    expect(JSON.stringify(result)).not.toContain('secret=k');
    repo.listarArquivosGrandes.mockReturnValue([]);
  });
  it('falhas atuais e pausa de seguranca impedem falso ok sem expor erro cru', () => {
    const pipeline = require('../pipeline/coordinator');
    pipeline.enabled.mockReturnValue(true);
    pipeline.status.mockReturnValue({
      active: null,
      counts: [],
      oldest_pending: null,
      safety: { paused: true, reason: 'r2_guard_stale' },
      failures: [{ id: 1, kind: 'extract', error: 'worker_interrupted secret=abc' }],
    });
    repo.contarRecentesSemResumo.mockReturnValue({ total: 9, semResumo: 0, semTexto: 4 });
    const result = getSaudePipeline({ agora: AGORA });
    expect(result.status).toBe('alerta');
    expect(result.motivos).toEqual(
      expect.arrayContaining(['tarefas_atuais_com_falha', 'escritas_pausadas:r2_guard_stale'])
    );
    expect(JSON.stringify(result)).not.toContain('secret=abc');
  });
  it('file-limit and source-review failures await review; genuine failures still alert', () => {
    const pipeline = require('../pipeline/coordinator');
    pipeline.enabled.mockReturnValue(true);
    const state = {
      active: null,
      counts: [],
      oldest_pending: null,
      oldest_pending_recent: null,
      safety: { paused: false },
      failures: [
        { id: 1, kind: 'extract', error: 'maxContentLength size of 52428800 exceeded' },
        { id: 2, kind: 'extract', error: 'Texto insuficiente: extracao/OCR exige revisao' },
      ],
    };
    pipeline.status.mockReturnValue(state);
    repo.getUltimoResumoOk.mockReturnValue({ em: AGORA.toISOString() });
    repo.contarRecentesSemResumo.mockReturnValue({ total: 9, semResumo: 0, semTexto: 0 });
    let result = getSaudePipeline({ agora: AGORA });
    expect(result.motivos).not.toContain('tarefas_atuais_com_falha');
    expect(result.avisos).toContain('documentos_aguardando_revisao');
    expect(result.status).toBe('ok');
    expect(result.pipeline.aguardando_revisao).toBe(2);
    expect(result.pipeline.falhas_reais).toBe(0);
    state.failures.push({ id: 3, kind: 'items', error: 'too_big trecho_fonte invalid' });
    result = getSaudePipeline({ agora: AGORA });
    expect(result.status).toBe('alerta');
    expect(result.motivos).toContain('tarefas_atuais_com_falha');
    expect(result.pipeline.falhas_reais).toBe(1);
  });
  it('saida da IA rejeitada pelo contrato estrito aguarda revisao e nao alerta', () => {
    const pipeline = require('../pipeline/coordinator');
    pipeline.enabled.mockReturnValue(true);
    const issues = JSON.stringify([
      { expected: 'string', code: 'invalid_type', path: ['resultado_global', 'descricao'], message: 'Invalid input: expected string, received null' },
    ]);
    pipeline.status.mockReturnValue({
      active: null,
      counts: [],
      oldest_pending: null,
      oldest_pending_recent: null,
      safety: { paused: false },
      failures: [{ id: 4, kind: 'items', error: issues }],
    });
    repo.getUltimoResumoOk.mockReturnValue({ em: AGORA.toISOString() });
    repo.contarRecentesSemResumo.mockReturnValue({ total: 9, semResumo: 0, semTexto: 0 });
    const result = getSaudePipeline({ agora: AGORA });
    expect(result.motivos).not.toContain('tarefas_atuais_com_falha');
    expect(result.avisos).toContain('documentos_aguardando_revisao');
    expect(result.pipeline.falhas_reais).toBe(0);
    expect(result.pipeline.aguardando_revisao).toBe(1);
  });

  it('uses complete failure counts even when all ten displayed failures are awaiting review', () => {
    const pipeline = require('../pipeline/coordinator');
    pipeline.enabled.mockReturnValue(true);
    pipeline.status.mockReturnValue({
      counts: [], safety: { paused: false },
      failures: Array.from({ length: 10 }, (_, id) => ({ id, kind: 'items', error: 'texto_baixa_qualidade_ocr' })),
      failure_counts: [{ categoria: 'revisao_fonte', total: 400 }, { categoria: 'timeout', total: 2 }],
    });
    repo.getUltimoResumoOk.mockReturnValue({ em: AGORA.toISOString() });
    repo.contarRecentesSemResumo.mockReturnValue({ total: 9, semResumo: 0, semTexto: 0 });
    const result = getSaudePipeline({ agora: AGORA });
    expect(result.motivos).toContain('tarefas_atuais_com_falha');
    expect(result.pipeline).toMatchObject({ falhas_reais: 2, aguardando_revisao: 400 });
    expect(result.pipeline.failure_counts).toEqual([
      { categoria: 'revisao_fonte', total: 400 }, { categoria: 'timeout', total: 2 },
    ]);
  });
});

describe('pipeline-saude-service: falhas esgotadas antigas', () => {
  const montar = (recentes) => {
    const pipeline = require('../pipeline/coordinator');
    pipeline.enabled.mockReturnValue(true);
    pipeline.status.mockReturnValue({
      counts: [], safety: { paused: false }, failures: [],
      failure_counts: [{ categoria: 'timeout', total: 2 }],
      failure_counts_recentes: recentes,
    });
    repo.getUltimoResumoOk.mockReturnValue({ em: AGORA.toISOString() });
    repo.contarRecentesSemResumo.mockReturnValue({ total: 9, semResumo: 0, semTexto: 0 });
    return getSaudePipeline({ agora: AGORA });
  };

  it('falha esgotada e antiga vira aviso, não derruba o status (nem o e-mail do workflow)', () => {
    const result = montar([]);
    expect(result.motivos).not.toContain('tarefas_atuais_com_falha');
    expect(result.status).toBe('ok');
    expect(result.avisos).toContain('falhas_antigas_sem_reprocesso');
    expect(result.pipeline).toMatchObject({ falhas_reais: 0, falhas_antigas: 2 });
  });

  it('falha recente continua gerando alerta', () => {
    const result = montar([{ categoria: 'timeout', total: 1 }]);
    expect(result.motivos).toContain('tarefas_atuais_com_falha');
    expect(result.pipeline).toMatchObject({ falhas_reais: 1, falhas_antigas: 1 });
  });
});

describe('pipeline-saude-service: campanha historica', () => {
  const config = require('../config');
  const original = config.pipelineHistoricalDocsPerDay;
  beforeEach(() => {
    repo.getUltimoResumoOk.mockReturnValue({ em: AGORA.toISOString() });
    repo.getUltimoErroResumo.mockReturnValue(null);
    repo.contarRecentesSemResumo.mockReturnValue({ total: 9, semResumo: 0, semTexto: 0 });
    scheduler.getStatus.mockReturnValue({ enabled: true });
    require('../pipeline/coordinator').enabled.mockReturnValue(false);
  });
  afterEach(() => { config.pipelineHistoricalDocsPerDay = original; });

  it('com limite padrao nao consulta nem expoe campanha', () => {
    const s = getSaudePipeline({ agora: AGORA });
    expect(s.campanha).toBeUndefined();
    expect(repo.getCampanhaHistorica).not.toHaveBeenCalled();
  });
  it('limite elevado expoe progresso e alerta em 429 sem expor o erro cru', () => {
    config.pipelineHistoricalDocsPerDay = 50;
    repo.getCampanhaHistorica.mockReturnValue({
      docsUltimas24h: 12, pendentes: 30, semResumoComTexto: 200,
      ultimaExecucaoEm: '2026-09-25T10:00:00Z', errosRecentes: ['429 rate limit key=abc', 'timeout'],
    });
    const s = getSaudePipeline({ agora: AGORA });
    expect(s.campanha).toMatchObject({
      ativa: true, limite_docs_dia: 50, docs_24h: 12, pendentes: 30,
      sem_resumo_com_texto: 200, erros_limite_provider_24h: 1,
    });
    expect(s.campanha.consumo_24h).toEqual([{ kind: 'summary', execucoes: 2, docs: 2, erros: 1, min: 10 }]);
    expect(s.motivos).toContain('campanha_limite_provider');
    expect(s.status).toBe('alerta');
    expect(JSON.stringify(s)).not.toContain('key=abc');
  });
  it('falha de documento mostra o documento, as tentativas e se já houve retomada manual', () => {
    // Arrange
    const pipeline = require('../pipeline/coordinator');
    pipeline.enabled.mockReturnValue(true);
    pipeline.status.mockReturnValue({
      active: null, counts: [], oldest_pending: null, oldest_pending_recent: null,
      safety: { paused: false },
      failures: [
        { id: 9, kind: 'summary', entity: '2462', attempts: 4, retomada_manual: 1,
          error: 'Request timed out.' },
        { id: 8, kind: 'collection', entity: 'pncp', attempts: 1, retomada_manual: 0,
          error: 'PNCP HTTP 403' },
      ],
    });

    // Act
    const [resumo, coleta] = getSaudePipeline({ agora: AGORA }).pipeline.failures;

    // Assert
    expect(resumo).toEqual({ id: 9, kind: 'summary', categoria: 'timeout', documento_id: 2462,
      tentativas: 4, retomada_manual: true });
    expect(coleta).toEqual(expect.objectContaining({ id: 8, retomada_manual: false }));
    expect(coleta).not.toHaveProperty('documento_id');
  });
});
