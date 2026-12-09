'use strict';
const { DatabaseSync } = require('node:sqlite');
const { createQueue } = require('./queue');
const { hash, isRecent, transientError, localTime } = require('./policy');
let db, q;
const now = new Date('2026-09-30T19:00:00Z');
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  q = createQueue(db);
});
afterEach(() => db.close());
const task = { kind: 'summary', entity: 7, hash: 'abc', version: '1.1' };

test('health counts scan a covering index instead of reading large job records or sorting', () => {
  q.enqueue(task, now);
  q.enqueue({ ...task, kind: 'items' }, now);
  const plan = db.prepare('EXPLAIN QUERY PLAN SELECT status,kind,COUNT(*) AS total FROM pipeline_jobs GROUP BY status,kind')
    .all().map(row => row.detail).join('\n');
  expect(plan).toMatch(/USING COVERING INDEX/);
  expect(plan).not.toMatch(/TEMP B-TREE/);
  expect(q.status().counts).toEqual(expect.arrayContaining([
    { status: 'pending', kind: 'summary', total: 1 }, { status: 'pending', kind: 'items', total: 1 },
  ]));
});

test('recent historical errors use a selective index and preserve date, kind and error filters', () => {
  const sql = `SELECT error FROM pipeline_jobs WHERE historical=1 AND error IS NOT NULL
    AND finished_at >= ? AND kind IN ('summary','items')`;
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all('2026-11-04T00:00:00Z')
    .map(row => row.detail).join('\n');
  expect(plan).toMatch(/SEARCH pipeline_jobs USING INDEX pipeline_historical_errors/);
  const cases = [
    ['summary', true, '2026-11-04T10:00:00Z', 'timeout'],
    ['summary', true, '2026-10-01T10:00:00Z', 'old'],
    ['summary', false, '2026-11-04T10:00:00Z', 'recent publication'],
    ['items', true, '2026-11-04T10:00:00Z', null],
    ['source-check', true, '2026-11-04T10:00:00Z', 'wrong stage'],
  ];
  cases.forEach(([kind,historical,finished,error], entity) => {
    const job = q.enqueue({ kind, entity, historical, hash: 'x' }, now);
    db.prepare('UPDATE pipeline_jobs SET finished_at=?,error=? WHERE id=?').run(finished,error,job.id);
  });
  expect(db.prepare(sql).all('2026-11-04T00:00:00Z')).toEqual([{ error: 'timeout' }]);
});

test('failure totals include older unresolved failures beyond the ten displayed rows', () => {
  const old = q.enqueue({ ...task, entity: 'old' }, now);
  q.claim(now);
  q.finish(old.id, { error: 'Request timed out.' }, now);
  for (let i = 0; i < 11; i++) {
    const job = q.enqueue({ ...task, entity: `review-${i}` }, now);
    q.claim(now);
    q.finish(job.id, { error: 'texto_baixa_qualidade_ocr' }, now);
  }
  const state = q.status();
  expect(state.failures).toHaveLength(10);
  expect(state.failure_counts).toEqual(expect.arrayContaining([
    { categoria: 'timeout', total: 1 },
    { categoria: 'revisao_fonte', total: 11 },
  ]));
  const replacement = q.enqueue({ ...task, entity: 'old', hash: 'new' }, now);
  expect(replacement.status).toBe('pending');
  expect(q.status().failure_counts).toEqual([{ categoria: 'revisao_fonte', total: 11 }]);
});

test('failure_counts_recentes conta só falhas dentro da janela de 3 dias', () => {
  const velha = q.enqueue({ ...task, entity: 'velha' }, now);
  q.claim(now);
  q.finish(velha.id, { error: 'Request timed out.' }, now);
  const nova = q.enqueue({ ...task, entity: 'nova' }, now);
  q.claim(now);
  q.finish(nova.id, { error: 'Request timed out.' }, now);
  const dia = 24 * 3600000;
  db.prepare('UPDATE pipeline_jobs SET finished_at=? WHERE id=?')
    .run(new Date(now.getTime() - 5 * dia).toISOString(), velha.id);
  db.prepare('UPDATE pipeline_jobs SET finished_at=? WHERE id=?')
    .run(new Date(now.getTime() - 1 * dia).toISOString(), nova.id);
  const state = q.status(now);
  expect(state.failure_counts).toEqual([{ categoria: 'timeout', total: 2 }]);
  expect(state.failure_counts_recentes).toEqual([{ categoria: 'timeout', total: 1 }]);
});

test('checkpoints survive interruption and are cleared only with committed queue success', () => {
  const job = q.enqueue(task, now);
  const progress = require('./progress').createProgress(db, job.identity);
  progress.save('completed', true);
  q.claim(now);
  q.finish(job.id, { deferred: true }, now);
  expect(progress.load('completed')).toBe(true);
  const later = new Date(now.getTime() + 10000);
  q.claim(later);
  q.finish(job.id, { error: 'ECONNRESET', transient: true }, later);
  expect(progress.load('completed')).toBe(true);
  q.claim(new Date(later.getTime() + 30 * 60000));
  q.finish(job.id, { result: { ok: true } }, new Date(later.getTime() + 30 * 60000));
  expect(q.get(job.id).status).toBe('ok');
  expect(progress.load('completed')).toBeNull();
});

test('failed coordinator confirmation cannot discard checkpoints or partially record a run', () => {
  const job = q.enqueue(task, now);
  const progress = require('./progress').createProgress(db, job.identity);
  progress.save('completed', true);
  q.claim(now);
  db.exec(
    "CREATE TRIGGER fail_confirmation BEFORE UPDATE ON pipeline_jobs WHEN NEW.status='ok' BEGIN SELECT RAISE(ABORT,'interrupted confirmation'); END"
  );
  expect(() => q.finish(job.id, {}, now)).toThrow('interrupted confirmation');
  expect(q.get(job.id).status).toBe('running');
  expect(progress.load('completed')).toBe(true);
  expect(db.prepare('SELECT COUNT(*) AS n FROM pipeline_runs').get().n).toBe(0);
});
test('health distinguishes historical budget backlog from pending current work', () => {
  const yesterday = new Date(now.getTime() - 2 * 86400000);
  q.enqueue({ ...task, historical: true }, yesterday);
  expect(q.status().oldest_pending).toBe(yesterday.toISOString());
  expect(q.status().oldest_pending_recent).toBeNull();
  q.enqueue({ ...task, entity: 8, historical: false }, now);
  expect(q.status().oldest_pending_recent).toBe(now.toISOString());
});
test('checkpoint continuation remains pending without consuming failure attempts or losing time budget', () => {
  const a = q.enqueue({ ...task, historical: true }, now);
  q.claim(now);
  const end = new Date(now.getTime() + 8 * 60000);
  q.finish(a.id, { deferred: true }, end);
  expect(q.get(a.id)).toMatchObject({ status: 'pending', attempts: 0, error: null });
  expect(q.claim(end)).toBeNull();
  expect(q.claim(new Date(end.getTime() + 10000)).id).toBe(a.id);
  expect(db.prepare('SELECT SUM(duration_ms) AS ms FROM pipeline_runs').get().ms).toBe(8 * 60000);
});
test('same entity/stage/content/contract queues exactly once, including after restart', () => {
  const a = q.enqueue(task, now);
  expect(createQueue(db).enqueue(task, now).id).toBe(a.id);
  q.claim(now);
  q.finish(a.id, { result: { ok: true } }, now);
  expect(q.enqueue(task, now).status).toBe('ok');
  expect(q.enqueue({ ...task, hash: 'changed' }, now).id).not.toBe(a.id);
});
test('only one task can be running across coordinators', () => {
  q.enqueue(task, now);
  q.enqueue({ ...task, entity: 8 }, now);
  expect(q.claim(now)).toBeTruthy();
  expect(createQueue(db).claim(now)).toBeNull();
});
test('pause preserves public records and only claims backups', () => {
  q.enqueue(task, now);
  q.enqueue({ kind: 'backup', entity: 'db', hash: 'today', priority: 0 }, now);
  expect(q.claim(now, { paused: true }).kind).toBe('backup');
});
test('transient failures retry at 30m and 2h, never a fourth attempt', () => {
  const a = q.enqueue(task, now);
  let time = now;
  for (const delay of [30 * 60000, 2 * 3600000, 2 * 3600000]) {
    expect(q.claim(time).id).toBe(a.id);
    q.finish(a.id, { error: 'ECONNRESET', transient: true }, time);
    expect(q.claim(time)).toBeNull();
    time = new Date(time.getTime() + delay);
  }
  expect(q.get(a.id).status).toBe('failed');
  expect(q.claim(time)).toBeNull();
});
test('permanent errors never retry without changed input', () => {
  const a = q.enqueue(task, now);
  q.claim(now);
  q.finish(a.id, { error: 'HTTP 403', transient: false }, now);
  expect(q.claim(new Date(now.getTime() + 86400000))).toBeNull();
});
test('interrupted lease resumes without duplicate running work', () => {
  const a = q.enqueue(task, now);
  q.claim(now);
  expect(q.claim(new Date(now.getTime() + 12 * 60000)).id).toBe(a.id);
  expect(q.get(a.id).attempts).toBe(2);
});
test('historical budget cannot delay fresh summaries', () => {
  q.enqueue({ ...task, historical: true }, now);
  const old = q.claim(now);
  q.finish(old.id, {}, new Date(now.getTime() + 3600000));
  q.enqueue({ ...task, entity: 8, historical: true }, now);
  q.enqueue({ ...task, entity: 9, historical: false }, now);
  expect(q.claim(new Date(now.getTime() + 3600000)).entity).toBe('9');
});
test('technical dates do not change signatures or turn old publications into recent', () => {
  expect(hash({ valor: 10, atualizado_em: 'today', nested: { criado_em: 'old' } })).toBe(
    hash({ nested: { criado_em: 'today' }, valor: 10, atualizado_em: 'old' })
  );
  expect(isRecent({ ano: 2025, coletado_em: '2026-09-30', atualizado_em: '2026-09-30' }, now)).toBe(
    false
  );
  expect(isRecent({ ano: 2026, data_publicacao: '2026-09-29' }, now)).toBe(true);
  expect(localTime(new Date('2026-10-01T01:00:00Z')).day).toBe('2026-09-30');
  expect(transientError('maxContentLength size exceeded')).toBe(false);
  expect(transientError('Request timed out.')).toBe(true);
  expect(transientError('404 status code')).toBe(false);
  expect(
    transientError(
      "Resposta da IA nao retornou JSON valido: Expected ':' after property name in JSON at position 3321"
    )
  ).toBe(true);
  expect(transientError('Resposta da IA nao contem JSON valido')).toBe(true);
});
test('ten historical documents per local day includes backlog created yesterday', () => {
  for (let i = 0; i < 11; i++) {
    q.enqueue({ ...task, entity: i, historical: true }, new Date(now.getTime() - 86400000));
  }
  for (let i = 0; i < 10; i++) {
    const job = q.claim(now);
    q.finish(job.id, {}, now);
  }
  expect(q.claim(now)).toBeNull();
});
test('historical documents per day is configurable for a catch-up task force', () => {
  const big = createQueue(new DatabaseSync(':memory:'), { historicalDocsPerDay: 3 });
  for (let i = 0; i < 5; i++) {
    big.enqueue({ ...task, entity: i, historical: true }, now);
  }
  for (let i = 0; i < 3; i++) {
    big.finish(big.claim(now).id, {}, now);
  }
  expect(big.claim(now)).toBeNull();
});
test('historical daily time budget is configurable', () => {
  const tiny = createQueue(new DatabaseSync(':memory:'), { historicalBudgetMs: 1 });
  tiny.enqueue({ ...task, entity: 1, historical: true }, now);
  tiny.enqueue({ ...task, entity: 2, historical: true }, now);
  tiny.finish(tiny.claim(now).id, {}, new Date(now.getTime() + 5000));
  expect(tiny.claim(new Date(now.getTime() + 6000))).toBeNull();
});
test('retries consume the historical time budget instead of resetting it', () => {
  const job = q.enqueue({ ...task, historical: true }, now);
  q.claim(now);
  q.finish(job.id, { error: 'ECONNRESET', transient: true }, new Date(now.getTime() + 25 * 60000));
  const later = new Date(now.getTime() + 60 * 60000);
  q.claim(later);
  q.finish(
    job.id,
    { error: 'ECONNRESET', transient: true },
    new Date(later.getTime() + 25 * 60000)
  );
  q.enqueue({ ...task, entity: 8, historical: true }, later);
  expect(q.claim(new Date(later.getTime() + 3 * 3600000))).toBeNull();
});

test('status separates retry backoff and historical budget waits from stalled current work', () => {
  const old = new Date(now.getTime() - 3 * 86400000);
  const backoff = q.enqueue({ ...task, entity: 21, historical: false }, old);
  db.prepare('UPDATE pipeline_jobs SET available_at=? WHERE id=?').run(
    new Date(now.getTime() + 3600000).toISOString(),
    backoff.id
  );
  q.enqueue({ ...task, entity: 22, historical: true }, old);
  const status = q.status(now);
  expect(status.waiting).toEqual({ retry: 1, historical_budget: 1, ready_recent: 0 });
  expect(status.oldest_pending_recent).toBeNull();
  q.enqueue({ ...task, entity: 23, historical: false }, old);
  expect(q.status(now).waiting.ready_recent).toBe(1);
  expect(q.status(now).oldest_pending_recent).toBe(old.toISOString());
});

describe('orcamento historico: falhas nao queimam o orcamento de resumos', () => {
  const MIN = 60000;
  const hist = { ...task, historical: true };
  const falha = (queue, job, inicio, minutos) =>
    queue.finish(
      job.id,
      { error: 'contrato_rejeitado' },
      new Date(inicio.getTime() + minutos * MIN)
    );

  test('execucao que falha nao consome o orcamento nem a vaga de doc', () => {
    const fq = createQueue(db, {
      historicalDocsPerDay: 1,
      historicalBudgetMs: 10 * MIN,
      historicalFailBudgetMs: 30 * MIN,
    });
    const a = fq.enqueue({ ...hist, entity: 1 }, now);
    fq.claim(now);
    falha(fq, a, now, 12); // 12 min de falha > orcamento de 10 min
    const fim = new Date(now.getTime() + 12 * MIN);
    fq.enqueue({ ...hist, entity: 2 }, now);
    expect(fq.claim(fim).entity).toBe('2');
  });

  test('falhas alem do teto proprio bloqueiam o historico, nao o recente', () => {
    const fq = createQueue(db, { historicalBudgetMs: 600 * MIN, historicalFailBudgetMs: 10 * MIN });
    const a = fq.enqueue({ ...hist, entity: 1 }, now);
    fq.claim(now);
    falha(fq, a, now, 11);
    const fim = new Date(now.getTime() + 11 * MIN);
    fq.enqueue({ ...hist, entity: 2 }, now);
    expect(fq.claim(fim)).toBeNull();
    fq.enqueue({ ...task, entity: 3, historical: false }, now);
    expect(fq.claim(fim).entity).toBe('3');
  });

  test('teto de falhas padrao e 25% do orcamento', () => {
    const fq = createQueue(db, { historicalBudgetMs: 40 * MIN });
    const a = fq.enqueue({ ...hist, entity: 1 }, now);
    fq.claim(now);
    falha(fq, a, now, 11); // > 10 min = 25% de 40
    fq.enqueue({ ...hist, entity: 2 }, now);
    expect(fq.claim(new Date(now.getTime() + 11 * MIN))).toBeNull();
  });

  test('sucesso continua consumindo o orcamento', () => {
    const fq = createQueue(db, { historicalBudgetMs: 10 * MIN });
    const a = fq.enqueue({ ...hist, entity: 1 }, now);
    fq.claim(now);
    fq.finish(a.id, { result: {} }, new Date(now.getTime() + 11 * MIN));
    fq.enqueue({ ...hist, entity: 2 }, now);
    expect(fq.claim(new Date(now.getTime() + 11 * MIN))).toBeNull();
  });

  test('lease expirado e registrado como execucao com falha', () => {
    const a = q.enqueue(hist, now);
    q.claim(now);
    q.claim(new Date(now.getTime() + 12 * MIN));
    expect(db.prepare('SELECT ok FROM pipeline_runs WHERE job_id = ?').get(a.id).ok).toBe(0);
  });

  test('tabela pipeline_runs antiga ganha a coluna ok sem perder historico', () => {
    const old = new DatabaseSync(':memory:');
    old.exec(`CREATE TABLE pipeline_runs (id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL,
      kind TEXT NOT NULL, entity TEXT NOT NULL, historical INTEGER NOT NULL,
      finished_at TEXT NOT NULL, duration_ms INTEGER NOT NULL);
      INSERT INTO pipeline_runs VALUES (1, 1, 'summary', '7', 1, '2026-09-30T00:00:00Z', 1000);`);
    createQueue(old);
    expect(old.prepare('SELECT ok FROM pipeline_runs').get().ok).toBe(1);
    old.close();
  });
});

test('migracao marca como falha as execucoes antigas cujo job guarda erro', () => {
  const old = new DatabaseSync(':memory:');
  createQueue(old);
  old.exec('DROP TABLE pipeline_runs');
  old.exec(`CREATE TABLE pipeline_runs (id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL,
    kind TEXT NOT NULL, entity TEXT NOT NULL, historical INTEGER NOT NULL,
    finished_at TEXT NOT NULL, duration_ms INTEGER NOT NULL)`);
  const job = old.prepare(`INSERT INTO pipeline_jobs
    (id, identity, kind, entity, input_hash, version, payload, status, error, available_at, created_at)
    VALUES (?, ?, 'items', '7', 'h', '1', '{}', ?, ?, 'x', 'x')`);
  job.run(1, 'a', 'failed', 'contrato_rejeitado');
  job.run(2, 'b', 'ok', null);
  const run = old.prepare(
    "INSERT INTO pipeline_runs (job_id, kind, entity, historical, finished_at, duration_ms) VALUES (?, 'items', '7', 1, 'x', 1000)"
  );
  run.run(1);
  run.run(2);

  createQueue(old);

  const ok = old.prepare('SELECT job_id, ok FROM pipeline_runs ORDER BY job_id').all();
  expect(ok.map(r => [r.job_id, r.ok])).toEqual([
    [1, 0],
    [2, 1],
  ]);
  old.close();
});

describe('teto diario de tempo para items historicos', () => {
  const MIN = 60000;
  const hist = { ...task, historical: true };
  const gasta = (queue, kind, entity, minutos) => {
    queue.enqueue({ ...hist, kind, entity, hash: `g${entity}` }, now);
    const job = queue.claim(now);
    queue.finish(job.id, { result: {} }, new Date(now.getTime() + minutos * MIN));
  };

  test('items historico para ao estourar o teto, summary historico segue', () => {
    const fq = createQueue(db, {
      historicalBudgetMs: 600 * MIN,
      historicalItemsBudgetMs: 30 * MIN,
    });
    gasta(fq, 'items', 1, 31);
    const fim = new Date(now.getTime() + 31 * MIN);
    fq.enqueue({ ...hist, kind: 'items', entity: 2, hash: 'i2' }, now);
    expect(fq.claim(fim)).toBeNull();
    fq.enqueue({ ...hist, kind: 'summary', entity: 3, hash: 's3' }, now);
    expect(fq.claim(fim).entity).toBe('3');
  });

  test('items recente nao tem teto', () => {
    const fq = createQueue(db, {
      historicalBudgetMs: 600 * MIN,
      historicalItemsBudgetMs: 30 * MIN,
    });
    gasta(fq, 'items', 1, 31);
    fq.enqueue({ ...task, kind: 'items', entity: 4, hash: 'i4', historical: false }, now);
    expect(fq.claim(new Date(now.getTime() + 31 * MIN)).entity).toBe('4');
  });

  test('teto padrao de items e 25% do orcamento', () => {
    const fq = createQueue(db, { historicalBudgetMs: 120 * MIN });
    gasta(fq, 'items', 1, 31); // > 30 min = 25% de 120
    fq.enqueue({ ...hist, kind: 'items', entity: 2, hash: 'i2' }, now);
    expect(fq.claim(new Date(now.getTime() + 31 * MIN))).toBeNull();
  });
});

describe('teto de tempo por documento em items historico', () => {
  const MIN = 60000;
  const itens = { ...task, kind: 'items', historical: true };
  const fatia = (queue, job, inicio, minutos) => {
    queue.finish(job.id, { deferred: true }, new Date(inicio.getTime() + minutos * MIN));
    return new Date(inicio.getTime() + minutos * MIN + 20000);
  };

  test('doc que passa do teto vira revisao em vez de ganhar outra fatia', () => {
    const fq = createQueue(db, {
      historicalBudgetMs: 6000 * MIN,
      historicalItemsJobCapMs: 30 * MIN,
    });
    const job = fq.enqueue(itens, now);
    fq.claim(now);
    const depois = fatia(fq, job, now, 31);

    expect(fq.claim(depois)).toBeNull();
    expect(fq.get(job.id)).toMatchObject({ status: 'failed' });
    expect(fq.get(job.id).error).toMatch(/exige revisao/);
  });

  test('doc abaixo do teto continua sendo processado', () => {
    const fq = createQueue(db, {
      historicalBudgetMs: 6000 * MIN,
      historicalItemsJobCapMs: 30 * MIN,
    });
    const job = fq.enqueue(itens, now);
    fq.claim(now);
    const depois = fatia(fq, job, now, 8);

    expect(fq.claim(depois).id).toBe(job.id);
  });

  test('items recente e outros tipos nao tem o teto por documento', () => {
    const fq = createQueue(db, {
      historicalBudgetMs: 6000 * MIN,
      historicalItemsJobCapMs: 30 * MIN,
    });
    const recente = fq.enqueue({ ...itens, historical: false, entity: 2 }, now);
    fq.claim(now);
    const depois = fatia(fq, recente, now, 31);
    expect(fq.claim(depois).id).toBe(recente.id);

    const resumo = fq.enqueue({ ...task, historical: true, entity: 3 }, now);
    fq.finish(recente.id, { result: {} }, depois);
    fq.claim(depois);
    const depoisResumo = fatia(fq, resumo, depois, 31);
    expect(fq.claim(depoisResumo).id).toBe(resumo.id);
  });

  test('teto padrao por documento e 30 minutos', () => {
    const fq = createQueue(db, { historicalBudgetMs: 6000 * MIN });
    const job = fq.enqueue(itens, now);
    fq.claim(now);
    const depois = fatia(fq, job, now, 31);
    expect(fq.claim(depois)).toBeNull();
    expect(fq.get(job.id).status).toBe('failed');
  });
});

test('lease do backup acompanha o limite maior, senao a recuperacao de lease vencida o mata a 11 min', () => {
  const { limiteExecucaoMs } = require('./policy');
  q.enqueue({ kind: 'backup', entity: 'database', hash: 'dia', priority: 0 }, now);

  const job = q.claim(now);

  const leaseMs = Date.parse(job.lease_until) - now.getTime();
  expect(job.kind).toBe('backup');
  expect(leaseMs).toBeGreaterThan(limiteExecucaoMs('backup'));
});

test('lease das demais tarefas continua em 11 minutos', () => {
  q.enqueue(task, now);

  const job = q.claim(now);

  expect(Date.parse(job.lease_until) - now.getTime()).toBe(11 * 60000);
});

test('falha listada diz se já teve a retomada manual única', () => {
  // Arrange
  const job = q.enqueue({ ...task, entity: 66 }, now);
  q.claim(now);
  q.finish(job.id, { error: 'Request timed out.' }, now);
  const antes = q.status().failures[0].retomada_manual;
  q.setMeta(`manual_recovery:${job.id}`, { reason: 'teste' });

  // Act
  const depois = q.status().failures[0].retomada_manual;

  // Assert
  expect(antes).toBe(0);
  expect(depois).toBe(1);
});
