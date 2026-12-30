'use strict';
const { DatabaseSync } = require('node:sqlite');
const { createQueue } = require('./queue');
const { createProgress } = require('./progress');
const { recoverFailedJobs, listarCandidatos, retomarCategoria } = require('./recover-failed-jobs');
let db, q;
const now = new Date('2026-11-05T01:00:00Z');
const reason = 'Runtime corrigido; uma retomada manual com a mesma fonte';
beforeEach(() => { db = new DatabaseSync(':memory:'); q = createQueue(db); });
afterEach(() => db.close());
function failed({ kind = 'summary', entity = '992', attempts = 3, error = 'Request timed out.',
  payload = {}, hash = 'source-hash' } = {}) {
  const job = q.enqueue({ kind, entity, hash, version: '1.1:resume-1', historical: true, payload }, now);
  db.prepare("UPDATE pipeline_jobs SET status='failed',attempts=?,error=? WHERE id=?").run(attempts, error, job.id);
  createProgress(db, job.identity).save('verified-chunk', { valid: true });
  return job;
}
const options = ids => ({ jobIds: ids, reason, validateInput: () => true, assertSafety: () => {}, now });

test('dry-run identifies eligible jobs without changing their state or attempt count', () => {
  const job = failed({ attempts: 1 });
  expect(recoverFailedJobs(db, options([job.id])).changes).toHaveLength(1);
  expect(q.get(job.id)).toMatchObject({ status: 'failed', attempts: 1 });
  expect(q.meta(`manual_recovery:${job.id}`)).toBeNull();
});

test('exhausted job needs explicit bounded recovery; identity, progress, budget and attempt history survive', () => {
  const job = failed();
  expect(recoverFailedJobs(db, options([job.id])).blocked[0].reason).toBe('attempts_exhausted');
  const opts = { ...options([job.id]), allowExhausted: true, apply: true };
  recoverFailedJobs(db, opts);
  expect(q.get(job.id)).toMatchObject({ identity: job.identity, status: 'pending', attempts: 3, historical: 1 });
  expect(createProgress(db, job.identity).load('verified-chunk')).toEqual({ valid: true });
  const capped = createQueue(db, { historicalBudgetMs: 0 });
  expect(capped.claim(now)).toBeNull();
  q.claim(now);
  q.finish(job.id, { error: 'Request timed out.', transient: true }, now);
  expect(q.get(job.id)).toMatchObject({ status: 'failed', attempts: 4 });
  expect(recoverFailedJobs(db, opts).blocked[0].reason).toBe('already_recovered');
});

test('stale inputs, newer work and quality review never get blindly retried', () => {
  const stale = failed({ entity: '1', attempts: 1 });
  const replaced = failed({ entity: '2', attempts: 1 });
  q.enqueue({ kind: 'summary', entity: '2', hash: 'new', version: '1.1:resume-1' }, now);
  const review = failed({ entity: '3', attempts: 1, error: 'Texto insuficiente: extracao/OCR exige revisao' });
  const report = recoverFailedJobs(db, {
    ...options([stale.id, replaced.id, review.id]), apply: true,
    validateInput: job => job.id !== stale.id,
  });
  expect(report.changes).toEqual([]);
  expect(report.blocked.map(row => row.reason)).toEqual(['input_changed', 'newer_job', 'not_recoverable']);
});

test('PNCP access refusal is eligible only for its collection; safety failure prevents all writes', () => {
  const pncp = failed({ kind: 'collection', entity: 'pncp', attempts: 1, error: 'PNCP HTTP 403' });
  const other = failed({ kind: 'collection', entity: 'camara_legislacao', attempts: 1, error: 'PNCP HTTP 403' });
  const opts = { ...options([pncp.id, other.id]), apply: true, assertSafety: () => { throw new Error('backup vencido'); } };
  expect(() => recoverFailedJobs(db, opts)).toThrow('backup vencido');
  expect(q.get(pncp.id).status).toBe('failed');
  const report = recoverFailedJobs(db, { ...opts, assertSafety: () => {} });
  expect(report.changes).toHaveLength(1);
  expect(report.blocked).toEqual([{ id: other.id, reason: 'not_recoverable' }]);
});

test('a validation failure rolls back earlier changes and recovery audit records', () => {
  const a = failed({ entity: '1', attempts: 1 });
  const b = failed({ entity: '2', attempts: 1 });
  expect(() => recoverFailedJobs(db, {
    ...options([a.id, b.id]), apply: true,
    validateInput: job => { if (job.id === b.id) { throw new Error('source unavailable'); } return true; },
  })).toThrow('source unavailable');
  expect(q.get(a.id).status).toBe('failed');
  expect(q.meta(`manual_recovery:${a.id}`)).toBeNull();
});

test('rejects unbounded or duplicate selections and requires explicit source/safety checks', () => {
  const job = failed({ attempts: 1 });
  expect(() => recoverFailedJobs(db, options([job.id, job.id]))).toThrow(/IDs/);
  expect(() => recoverFailedJobs(db, options(Array.from({ length: 11 }, (_, i) => i + 1)))).toThrow(/IDs/);
  expect(() => recoverFailedJobs(db, { ...options([job.id]), validateInput: undefined })).toThrow(/obrigatorios/);
});

describe('contrato_rejeitado em itens', () => {
  // Saída incompleta recusada pelo contrato estrito (ZodError serializado como lista de issues).
  const ZOD = '[{"code":"invalid_type","expected":"string","path":["itens_solicitados",0,"descricao"]}]';

  test('itens recusados pelo contrato estrito podem ser retomados uma vez, com checkpoints', () => {
    const job = failed({ kind: 'items', entity: '501', attempts: 1, error: ZOD });
    const opts = { ...options([job.id]), apply: true };

    const report = recoverFailedJobs(db, opts);

    expect(report.changes).toEqual([expect.objectContaining({ id: job.id, kind: 'items' })]);
    expect(q.get(job.id)).toMatchObject({ status: 'pending', attempts: 1, error: null });
    expect(createProgress(db, job.identity).load('verified-chunk')).toEqual({ valid: true });
    expect(q.meta(`manual_recovery:${job.id}`)).toMatchObject({ category: 'contrato_rejeitado' });
  });

  test('contrato_rejeitado fora de itens e revisão de fonte continuam bloqueados', () => {
    const resumo = failed({ kind: 'summary', entity: '502', attempts: 1, error: ZOD });
    const fonte = failed({ kind: 'items', entity: '503', attempts: 1,
      error: 'Itens: mais de um resultado global; exige revisao por fonte' });

    const report = recoverFailedJobs(db, options([resumo.id, fonte.id]));

    expect(report.blocked).toEqual([
      { id: resumo.id, reason: 'not_recoverable' },
      { id: fonte.id, reason: 'not_recoverable' },
    ]);
  });
});

describe('listarCandidatos', () => {
  const ZOD = '[{"code":"too_small","minimum":1,"path":["itens_solicitados"]}]';

  test('lista só a falha mais recente de cada etapa, da categoria pedida e ainda não retomada', () => {
    const a = failed({ kind: 'items', entity: '601', attempts: 1, error: ZOD });
    const b = failed({ kind: 'items', entity: '602', attempts: 3, error: ZOD });
    const jaRetomado = failed({ kind: 'items', entity: '603', attempts: 1, error: ZOD });
    q.setMeta(`manual_recovery:${jaRetomado.id}`, { at: now.toISOString() });
    failed({ kind: 'items', entity: '604', attempts: 1, error: 'Request timed out.' });
    failed({ kind: 'items', entity: '605', attempts: 1, error: ZOD });
    q.enqueue({ kind: 'items', entity: '605', hash: 'novo', version: '3' }, now);

    const candidatos = listarCandidatos(db, { categoria: 'contrato_rejeitado' });

    expect(candidatos.map(c => c.id)).toEqual([b.id, a.id]);
    expect(candidatos[0]).toEqual({ id: b.id, kind: 'items', entity: '602', attempts: 3 });
  });

  test('respeita o limite e recusa categoria que não pode ser retomada', () => {
    for (let i = 0; i < 12; i++) { failed({ kind: 'items', entity: String(700 + i), attempts: 1, error: ZOD }); }

    expect(listarCandidatos(db, { categoria: 'contrato_rejeitado', limite: 10 })).toHaveLength(10);
    expect(() => listarCandidatos(db, { categoria: 'timeout' })).toThrow(/categoria/);
  });
});

describe('texto_baixa_qualidade_ocr em resumo de anexo', () => {
  const OCR = 'texto_baixa_qualidade_ocr';
  const anexo = (anexoId, extra = {}) => failed({ kind: 'anexo-summary', entity: '800', attempts: 1,
    error: OCR, payload: { documentoId: 800, anexoId }, hash: `texto-${anexoId}`, ...extra });

  test('retoma o resumo de anexo recusado pelo gate de OCR', () => {
    const job = anexo(1);

    expect(recoverFailedJobs(db, { ...options([job.id]), apply: true }).changes).toHaveLength(1);
    expect(q.get(job.id)).toMatchObject({ status: 'pending', attempts: 1 });
  });

  test('anexo irmão do mesmo documento não bloqueia; job mais novo do mesmo anexo bloqueia', () => {
    const primeiro = anexo(1);
    const irmao = anexo(2);
    const repetido = anexo(3);
    anexo(3, { hash: 'texto-3-novo' });

    const report = recoverFailedJobs(db, options([primeiro.id, irmao.id, repetido.id]));

    expect(report.changes.map(c => c.id)).toEqual([primeiro.id, irmao.id]);
    expect(report.blocked).toEqual([{ id: repetido.id, reason: 'newer_job' }]);
  });

  test('lista em revisao_fonte só os anexos recusados pelo gate de OCR', () => {
    const a = anexo(1);
    const b = anexo(2);
    failed({ kind: 'items', entity: '801', attempts: 1,
      error: 'Itens: mais de um resultado global; exige revisao por fonte' });

    const candidatos = listarCandidatos(db, { categoria: 'revisao_fonte' });

    expect(candidatos.map(c => c.id)).toEqual([b.id, a.id]);
  });
});

describe('retomarCategoria', () => {
  const OCR = 'texto_baixa_qualidade_ocr';
  const anexo = anexoId => failed({ kind: 'anexo-summary', entity: String(900 + anexoId), attempts: 1,
    error: OCR, payload: { documentoId: 900 + anexoId, anexoId }, hash: `texto-${anexoId}` });
  const reprovados = new Set();
  const opcoes = extra => ({ categoria: 'revisao_fonte', reason, now, assertSafety: () => {},
    validateInput: job => (reprovados.has(job.id) ? 'texto_ainda_reprovado' : true), ...extra });
  beforeEach(() => reprovados.clear());

  test('percorre todos os candidatos em lotes de 10 e só conta na prévia', () => {
    const jobs = Array.from({ length: 23 }, (_, i) => anexo(i + 1));
    [jobs[0], jobs[11], jobs[22]].forEach(job => reprovados.add(job.id));

    const relatorio = retomarCategoria(db, opcoes());

    expect(relatorio).toMatchObject({ apply: false, lotes: 3, retomados: 20,
      bloqueados: { texto_ainda_reprovado: 3 } });
    expect(jobs.every(job => q.get(job.id).status === 'failed')).toBe(true);
  });

  test('com apply retoma até o teto pedido e deixa o resto para a próxima execução', () => {
    const jobs = Array.from({ length: 15 }, (_, i) => anexo(i + 1));
    reprovados.add(jobs[14].id);

    const relatorio = retomarCategoria(db, opcoes({ apply: true, max: 12 }));

    expect(relatorio.retomados).toBe(12);
    expect(jobs.filter(job => q.get(job.id).status === 'pending')).toHaveLength(12);
    expect(listarCandidatos(db, { categoria: 'revisao_fonte' }).map(c => c.id)).toHaveLength(3);
  });
});

describe('backup interrompido', () => {
  test('backup morto por timeout ou interrupcao do worker pode ser retomado uma vez', () => {
    const timeout = failed({ kind: 'backup', entity: 'database', attempts: 3, error: 'timeout: tarefa excedeu 10 minutos' });
    const interrompido = failed({ kind: 'backup', entity: 'db2', attempts: 3, error: 'worker_interrupted (exit null)' });

    const report = recoverFailedJobs(db, { ...options([timeout.id, interrompido.id]), allowExhausted: true });

    expect(report.changes.map(c => c.id)).toEqual([timeout.id, interrompido.id]);
  });

  test('backup recusado por falta de espaco ou guard do R2 nao e retomado as cegas', () => {
    const espaco = failed({ kind: 'backup', entity: 'database', attempts: 1,
      error: 'Sem espaco em disco para o backup: livre 10 MB, necessario 6000 MB' });

    expect(recoverFailedJobs(db, options([espaco.id])).blocked)
      .toEqual([{ id: espaco.id, reason: 'not_recoverable' }]);
  });
});

describe('recoverable — limite do provedor (429)', () => {
  it('libera resumo parado por 429 do provedor: a fonte não mudou, só a cota', () => {
    // Arrange
    const resumo = failed({ kind: 'summary', entity: '601', attempts: 3,
      error: '429 Too Many Requests: rate limit exceeded' });

    // Act
    const report = recoverFailedJobs(db, { ...options([resumo.id]), allowExhausted: true, apply: true });

    // Assert
    expect(report.blocked).toEqual([]);
    expect(q.get(resumo.id)).toMatchObject({ status: 'pending', attempts: 3 });
    expect(q.meta(`manual_recovery:${resumo.id}`)).toMatchObject({ category: 'limite_provider' });
  });

  it('estende a falha transitória do provedor para as outras etapas de IA', () => {
    // 19-20/12/2026: a função hospedada do modelo degradou e 94 tarefas de
    // summary/items/integrated/anexo-summary falharam sem caminho de retomada.
    const degradado = "400 Function id '948fe171': DEGRADED function cannot be invoked";
    const casos = [
      failed({ kind: 'items', entity: '602', attempts: 1, error: '429 Too Many Requests' }),
      failed({ kind: 'summary', entity: '603', attempts: 1, error: degradado }),
      failed({ kind: 'items', entity: '604', attempts: 1, error: degradado }),
      failed({ kind: 'integrated', entity: '605', attempts: 1, error: degradado }),
      failed({ kind: 'anexo-summary', entity: '606', attempts: 1, error: '503 status code (no body)' }),
    ];

    const report = recoverFailedJobs(db, { ...options(casos.map(c => c.id)), apply: true });

    expect(report.blocked).toEqual([]);
    for (const caso of casos) {
      expect(q.get(caso.id)).toMatchObject({ status: 'pending' });
    }
    expect(q.meta(`manual_recovery:${casos[1].id}`))
      .toMatchObject({ category: 'modelo_indisponivel' });
  });

  it('lista candidatos de modelo indisponível para retomada em lote', () => {
    const degradado = "400 Function id '948fe171': DEGRADED function cannot be invoked";
    const a = failed({ kind: 'integrated', entity: '701', attempts: 1, error: degradado });
    failed({ kind: 'items', entity: '702', attempts: 1, error: 'Request timed out.' });

    const candidatos = listarCandidatos(db, { categoria: 'modelo_indisponivel' });

    expect(candidatos).toEqual([{ id: a.id, kind: 'integrated', entity: '701', attempts: 1 }]);
  });

  it('alcança a falha legada da degradação gravada como 400 sem corpo, só antes do corte', () => {
    // 22/12/2026: a prévia de modelo_indisponivel deu zero porque as falhas de
    // 19-20/12 ficaram gravadas como "400 status code (no body)" ("outro").
    const legada = failed({ kind: 'summary', entity: '801', attempts: 1,
      error: '400 status code (no body)' });
    const recente = failed({ kind: 'summary', entity: '802', attempts: 1,
      error: '400 status code (no body)' });
    const outroGenerico = failed({ kind: 'summary', entity: '803', attempts: 1,
      error: 'algo inesperado aconteceu' });
    const setFinished = db.prepare('UPDATE pipeline_jobs SET finished_at=? WHERE id=?');
    setFinished.run('2026-12-20T04:21:00.000Z', legada.id);
    setFinished.run('2026-12-22T10:00:00.000Z', recente.id);
    setFinished.run('2026-12-20T04:21:00.000Z', outroGenerico.id);

    const candidatos = listarCandidatos(db, { categoria: 'modelo_indisponivel_legado' });

    expect(candidatos).toEqual([{ id: legada.id, kind: 'summary', entity: '801', attempts: 1 }]);
    const relatorio = retomarCategoria(db, {
      categoria: 'modelo_indisponivel_legado', reason, apply: true, max: 10,
      validateInput: () => true, assertSafety: () => {}, now,
    });
    expect(relatorio).toMatchObject({ retomados: 1, ids: [legada.id] });
    expect(q.get(legada.id)).toMatchObject({ status: 'pending' });
    expect(q.meta(`manual_recovery:${legada.id}`))
      .toMatchObject({ category: 'modelo_indisponivel_legado' });
    expect(q.get(recente.id)).toMatchObject({ status: 'failed' });
    expect(q.get(outroGenerico.id)).toMatchObject({ status: 'failed' });
  });
  it('libera uma segunda retomada legada para quem foi retomado durante a própria degradação', () => {
    // 30/12/2026: 88 das 89 falhas "outro" tinham sido retomadas em 20/12, ainda com o
    // modelo degradado, e falharam de novo com o mesmo 400 sem corpo. A retomada única
    // foi gasta contra o provedor fora do ar, sem chance real de gerar o conteúdo.
    const gasta = failed({ kind: 'anexo-summary', entity: '901', attempts: 2,
      error: '400 status code (no body)' });
    const depoisDoCorte = failed({ kind: 'anexo-summary', entity: '902', attempts: 2,
      error: '400 status code (no body)' });
    db.prepare('UPDATE pipeline_jobs SET finished_at=? WHERE id IN (?,?)')
      .run('2026-12-20T04:21:00.000Z', gasta.id, depoisDoCorte.id);
    const meta = db.prepare('INSERT INTO pipeline_meta(key,value) VALUES (?,?)');
    meta.run(`manual_recovery:${gasta.id}`, JSON.stringify({ at: '2026-12-20T03:00:00.000Z' }));
    meta.run(`manual_recovery:${depoisDoCorte.id}`, JSON.stringify({ at: '2026-12-22T21:30:00.000Z' }));
    const opcoes = { categoria: 'modelo_indisponivel_legado', reason, apply: true, max: 10,
      validateInput: () => true, assertSafety: () => {}, now };

    const candidatos = listarCandidatos(db, { categoria: 'modelo_indisponivel_legado' });
    const relatorio = retomarCategoria(db, opcoes);

    expect(candidatos.map(c => c.id)).toEqual([gasta.id]);
    expect(relatorio).toMatchObject({ retomados: 1, ids: [gasta.id] });
    expect(q.get(gasta.id)).toMatchObject({ status: 'pending', attempts: 2 });
    expect(q.meta(`manual_recovery_legado:${gasta.id}`))
      .toMatchObject({ category: 'modelo_indisponivel_legado' });
    expect(q.get(depoisDoCorte.id)).toMatchObject({ status: 'failed' });
  });

  it('não dá uma terceira chance depois da segunda retomada legada', () => {
    const job = failed({ kind: 'items', entity: '903', attempts: 2, error: '400 status code (no body)' });
    db.prepare('UPDATE pipeline_jobs SET finished_at=? WHERE id=?').run('2026-12-20T04:21:00.000Z', job.id);
    const meta = db.prepare('INSERT INTO pipeline_meta(key,value) VALUES (?,?)');
    meta.run(`manual_recovery:${job.id}`, JSON.stringify({ at: '2026-12-20T03:00:00.000Z' }));
    meta.run(`manual_recovery_legado:${job.id}`, JSON.stringify({ at: '2026-12-30T13:00:00.000Z' }));

    const report = recoverFailedJobs(db, { ...options([job.id]), apply: true });

    expect(listarCandidatos(db, { categoria: 'modelo_indisponivel_legado' })).toEqual([]);
    expect(report.blocked).toEqual([{ id: job.id, reason: 'already_recovered' }]);
  });
});
