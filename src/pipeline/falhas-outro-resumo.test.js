'use strict';
const { DatabaseSync } = require('node:sqlite');
const { createQueue } = require('./queue');
const { assinaturaSegura, resumirFalhasOutro } = require('./falhas-outro-resumo');

const now = new Date('2026-12-20T10:00:00Z');
let db, q;
beforeEach(() => { db = new DatabaseSync(':memory:'); q = createQueue(db); });
afterEach(() => db.close());

function falha({ kind = 'anexo-summary', entity = '10', error, finishedAt = '2026-12-20T10:00:00.000Z' }) {
  const job = q.enqueue({ kind, entity, hash: `h-${kind}-${entity}-${Math.random()}`, version: '1',
    payload: { documentoId: Number(entity) } }, now);
  db.prepare("UPDATE pipeline_jobs SET status='failed',attempts=1,error=?,finished_at=? WHERE id=?")
    .run(error, finishedAt, job.id);
  return job;
}

describe('falhas-outro-resumo', () => {
  describe('assinaturaSegura', () => {
    it('marca o 400 sem corpo exato, sem expor o texto', () => {
      expect(assinaturaSegura('400 status code (no body)')).toBe('http_400+sem_corpo+texto_exato');
    });

    it('distingue o 400 sem corpo embrulhado em outra mensagem', () => {
      expect(assinaturaSegura('Falha no anexo 3128: 400 status code (no body)'))
        .toBe('http_400+sem_corpo');
    });

    it('não toma dígitos de CPF ou valor por status HTTP', () => {
      expect(assinaturaSegura('Falha no anexo de CPF 123.456.789-09')).toBe('sem_assinatura');
      expect(assinaturaSegura('PNCP HTTP 526')).toBe('http_526');
    });

    it('devolve sem_assinatura quando nada reconhecível aparece', () => {
      expect(assinaturaSegura('algo inesperado no documento de Fulano')).toBe('sem_assinatura');
    });
  });

  describe('resumirFalhasOutro', () => {
    it('agrupa só as falhas atuais da categoria outro por etapa, assinatura e dia', () => {
      // Arrange
      falha({ entity: '1', error: '400 status code (no body)' });
      falha({ entity: '2', error: '400 status code (no body)' });
      falha({ kind: 'items', entity: '3', error: 'Falha: 400 status code (no body)',
        finishedAt: '2026-12-21T02:00:00.000Z' });
      falha({ kind: 'summary', entity: '4', error: 'Request timed out.' });

      // Act
      const linhas = resumirFalhasOutro(db);

      // Assert
      expect(linhas).toEqual([
        { kind: 'anexo-summary', assinatura: 'http_400+sem_corpo+texto_exato', dia: '2026-12-20',
          ja_retomada: 0, total: 2 },
        { kind: 'items', assinatura: 'http_400+sem_corpo', dia: '2026-12-21', ja_retomada: 0, total: 1 },
      ]);
    });

    it('ignora falha substituída por tarefa mais nova da mesma etapa e entidade', () => {
      falha({ entity: '5', error: '400 status code (no body)' });
      q.enqueue({ kind: 'anexo-summary', entity: '5', hash: 'nova', version: '1', payload: {} }, now);

      expect(resumirFalhasOutro(db)).toEqual([]);
    });

    it('conta as que já tiveram a retomada manual', () => {
      const job = falha({ entity: '6', error: '400 status code (no body)' });
      db.prepare('INSERT INTO pipeline_meta(key,value) VALUES (?,?)').run(`manual_recovery:${job.id}`, '{}');

      expect(resumirFalhasOutro(db)[0]).toMatchObject({ ja_retomada: 1, total: 1 });
    });
  });
});
