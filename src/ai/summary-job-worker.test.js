'use strict';

jest.mock('../db', () => ({
  finishResumoAiJobError: jest.fn(),
  finishResumoAiJobOk: jest.fn(),
  getNextPendingResumoAiJob: jest.fn(),
  getResumoAiByDocumentoHash: jest.fn(),
  markResumoAiJobProcessing: jest.fn(),
  recoverStaleResumoAiJobs: jest.fn(),
  estruturarProdutosDeResumoAi: jest.fn(),
}));
jest.mock('./summarize-document', () => ({ summarizeDocument: jest.fn() }));

const db = require('../db');
const { summarizeDocument } = require('./summarize-document');
const { PipelineYield } = require('../pipeline/progress');
const { processJob } = require('./summary-job-worker');

describe('summary-job-worker', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    db.markResumoAiJobProcessing.mockImplementation(id => ({
      id, documento_id: 2544, status: 'processando', force: false,
    }));
  });

  describe('processJob pelo pipeline (botão de resumir do admin)', () => {
    it('repassa o progresso para retomar os chunks salvos entre fatias', async () => {
      // Arrange: 11/12/2026 — sem o progresso, cada tentativa recomeçava do chunk 1 e
      // o documento de 21 chunks morria no teto de 10 min da tarefa.
      const progress = { load: jest.fn(), save: jest.fn(), checkTime: jest.fn() };
      summarizeDocument.mockResolvedValue({ texto_hash: 'h', contrato_versao: '1.1' });

      // Act
      await processJob({ id: 9, status: 'pendente' }, { progress });

      // Assert
      expect(summarizeDocument).toHaveBeenCalledWith(2544, expect.objectContaining({ progress }));
      expect(db.finishResumoAiJobOk).toHaveBeenCalledWith(9, null);
    });

    it('fim da fatia de tempo devolve a tarefa ao pipeline sem marcar erro', async () => {
      summarizeDocument.mockRejectedValue(new PipelineYield());

      await expect(processJob({ id: 9, status: 'pendente' }, { progress: {} }))
        .rejects.toMatchObject({ code: 'PIPELINE_YIELD' });
      expect(db.finishResumoAiJobError).not.toHaveBeenCalled();
    });

    it('erro real é registrado e propagado para o pipeline contar a tentativa', async () => {
      summarizeDocument.mockRejectedValue(new Error('Request timed out'));

      await expect(processJob({ id: 9, status: 'pendente' }, { progress: {} }))
        .rejects.toThrow('Request timed out');
      expect(db.finishResumoAiJobError).toHaveBeenCalledWith(9, 'Request timed out');
    });
  });

  it('fora do pipeline (sem progresso) registra o erro sem lançar', async () => {
    summarizeDocument.mockRejectedValue(new Error('falhou'));

    await expect(processJob({ id: 9, status: 'pendente' })).resolves.toBeUndefined();
    expect(db.finishResumoAiJobError).toHaveBeenCalledWith(9, 'falhou');
  });
});
