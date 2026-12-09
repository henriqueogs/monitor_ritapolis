'use strict';

const { getFailureCounts } = require('./failure-counts');
const { limiteExecucaoMs } = require('./policy');

// Durable, single-flight queue. Only technical tables are added; public IDs
// and source records are never renumbered or rebuilt.
// Historical (non-recent) AI work is throttled so it never starves fresh
// publications; both caps are overridable for a temporary catch-up.
const HISTORICAL_DOCS_PER_DAY = 10;
const HISTORICAL_BUDGET_MS = 3000000;

// Failed runs do not spend the summary budget, but have their own cap so a
// stuck stage cannot keep the VM retrying forever (default: 25% of the budget).
const FAIL_BUDGET_SHARE = 0.25;
// `items` re-reads whole licitacoes in 8-minute slices (one doc took 117 min and
// failed review at the end); historical items get a daily cap so summaries keep
// flowing (default: 25% of the budget, any outcome counts).
const ITEMS_BUDGET_SHARE = 0.25;
// Per-document ceiling for historical items. Measured in production (15/10/2026):
// 60 successful jobs never exceeded 19 min; the 2 jobs over 30 min (117 and 51 min)
// both ended in review. Past the cap the document waits for a person, keeping its
// checkpoints, instead of getting another 8-minute slice.
const ITEMS_JOB_CAP_MS = 30 * 60000;
const ITEMS_JOB_CAP_ERROR = 'Itens: leitura excede o limite de tempo por documento; exige revisao';

// Falha esgotada há mais tempo que isso deixa de ser "atual" para o alerta de saúde (vira aviso).
const JANELA_FALHAS_ATUAIS_MS = 3 * 24 * 3600000;
// Lease vence um minuto depois do teto de execução: antes disso a tarefa ainda pode estar viva.
const LEASE_FOLGA_MS = 60000;

function createQueue(
  db,
  {
    historicalDocsPerDay = HISTORICAL_DOCS_PER_DAY,
    historicalBudgetMs = HISTORICAL_BUDGET_MS,
    historicalFailBudgetMs = Math.floor(historicalBudgetMs * FAIL_BUDGET_SHARE),
    historicalItemsBudgetMs = Math.floor(historicalBudgetMs * ITEMS_BUDGET_SHARE),
    historicalItemsJobCapMs = ITEMS_JOB_CAP_MS,
  } = {}
) {
  db.exec(`CREATE TABLE IF NOT EXISTS pipeline_jobs (
    id INTEGER PRIMARY KEY, identity TEXT NOT NULL UNIQUE, kind TEXT NOT NULL,
    entity TEXT NOT NULL, input_hash TEXT NOT NULL, version TEXT NOT NULL,
    payload TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 50,
    historical INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
    available_at TEXT NOT NULL, created_at TEXT NOT NULL, started_at TEXT,
    finished_at TEXT, lease_until TEXT, result TEXT, error TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS pipeline_single_running
    ON pipeline_jobs((1)) WHERE status = 'running';
  CREATE INDEX IF NOT EXISTS pipeline_pending ON pipeline_jobs(status, priority, available_at);
  CREATE INDEX IF NOT EXISTS pipeline_status_kind ON pipeline_jobs(status, kind);
  CREATE INDEX IF NOT EXISTS pipeline_historical_errors ON pipeline_jobs(historical, finished_at, kind)
    WHERE error IS NOT NULL;
  CREATE INDEX IF NOT EXISTS pipeline_entity_stage ON pipeline_jobs(entity,kind,status,finished_at);
  CREATE TABLE IF NOT EXISTS pipeline_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS pipeline_runs (id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL, kind TEXT NOT NULL,
    entity TEXT NOT NULL, historical INTEGER NOT NULL, finished_at TEXT NOT NULL, duration_ms INTEGER NOT NULL);`);
  // Databases created before the `ok` flag: history defaults to successful, except
  // runs whose job still carries an error (they ate the budget without a result).
  if (
    !db
      .prepare('PRAGMA table_info(pipeline_runs)')
      .all()
      .some(c => c.name === 'ok')
  ) {
    db.exec('ALTER TABLE pipeline_runs ADD COLUMN ok INTEGER NOT NULL DEFAULT 1');
    db.exec(
      'UPDATE pipeline_runs SET ok = 0 WHERE job_id IN (SELECT id FROM pipeline_jobs WHERE error IS NOT NULL)'
    );
  }
  function get(id) {
    return db.prepare('SELECT * FROM pipeline_jobs WHERE id = ?').get(id);
  }
  function enqueue(
    { kind, entity, hash, version = '1', payload = {}, priority = 50, historical = false },
    now = new Date()
  ) {
    const identity = JSON.stringify([kind, String(entity), hash, version]);
    const old = db.prepare('SELECT * FROM pipeline_jobs WHERE identity = ?').get(identity);
    if (old) {
      return old;
    }
    const iso = now.toISOString();
    const row = db
      .prepare(
        `INSERT OR IGNORE INTO pipeline_jobs
      (identity, kind, entity, input_hash, version, payload, priority, historical, available_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
      )
      .get(
        identity,
        kind,
        String(entity),
        hash,
        version,
        JSON.stringify(payload),
        priority,
        Number(historical),
        iso,
        iso
      );
    return row || db.prepare('SELECT * FROM pipeline_jobs WHERE identity = ?').get(identity);
  }
  function claim(now = new Date(), { paused = false } = {}) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const iso = now.toISOString();
      const dayStart = `${require('./policy').localTime(now).day}T03:00:00.000Z`;
      // Expired tasks were killed or the coordinator died. Resume from the
      // committed source window/stage, with a bounded retry count.
      db.prepare(
        `INSERT INTO pipeline_runs(job_id,kind,entity,historical,finished_at,duration_ms,ok)
        SELECT id,kind,entity,historical,?,600000,0 FROM pipeline_jobs WHERE status = 'running' AND lease_until < ?`
      ).run(iso, iso);
      db.prepare(
        `UPDATE pipeline_jobs SET status = CASE WHEN attempts < 3 THEN 'pending' ELSE 'failed' END,
        lease_until = NULL, available_at = ?, error = 'worker_interrupted'
        WHERE status = 'running' AND lease_until < ?`
      ).run(iso, iso);
      db.prepare(
        `UPDATE pipeline_jobs SET status = 'failed', error = @erro, finished_at = @iso, lease_until = NULL
        WHERE kind = 'items' AND historical = 1 AND status = 'pending'
        AND (SELECT COALESCE(SUM(duration_ms),0) FROM pipeline_runs WHERE job_id = pipeline_jobs.id) >= @cap`
      ).run({ erro: ITEMS_JOB_CAP_ERROR, iso, cap: historicalItemsJobCapMs });
      const { spent, failedMs, itemsMs } = db
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN ok = 1 THEN duration_ms END),0) AS spent,
          COALESCE(SUM(CASE WHEN ok = 0 THEN duration_ms END),0) AS failedMs,
          COALESCE(SUM(CASE WHEN kind = 'items' THEN duration_ms END),0) AS itemsMs
        FROM pipeline_runs WHERE historical = 1 AND finished_at >= ?`
        )
        .get(dayStart);
      const aiKinds =
        "'extract','summary','items','integrated','facts','extract-anexo','anexo-summary'";
      const row = db
        .prepare(
          `SELECT * FROM pipeline_jobs WHERE status = 'pending' AND available_at <= ?
        AND (? = 0 OR kind = 'backup') AND ((? < @budgetMs AND (@failedMs = 0 OR @failedMs < @failBudgetMs)) OR historical = 0)
        AND (historical = 0 OR kind NOT IN (${aiKinds})
          OR entity IN (SELECT entity FROM pipeline_runs WHERE historical = 1 AND kind IN (${aiKinds}) AND ok = 1 AND finished_at >= @dayStart)
          OR (SELECT COUNT(DISTINCT entity) FROM pipeline_runs WHERE historical = 1 AND kind IN (${aiKinds}) AND ok = 1 AND finished_at >= @dayStart) < @docsPerDay)
        AND (historical = 0 OR kind <> 'items' OR @itemsMs = 0 OR @itemsMs < @itemsBudgetMs)
        AND NOT EXISTS (SELECT 1 FROM pipeline_jobs WHERE status = 'running')
        ORDER BY priority, created_at, id LIMIT 1`
        )
        .get(
          {
            dayStart,
            budgetMs: historicalBudgetMs,
            failedMs,
            failBudgetMs: historicalFailBudgetMs,
            itemsMs,
            itemsBudgetMs: historicalItemsBudgetMs,
            docsPerDay: historicalDocsPerDay,
          },
          iso,
          Number(paused),
          spent
        );
      if (row) {
        db.prepare(
          `UPDATE pipeline_jobs SET status = 'running', attempts = attempts + 1,
          started_at = ?, lease_until = ? WHERE id = ?`
        ).run(iso, new Date(now.getTime() + limiteExecucaoMs(row.kind) + LEASE_FOLGA_MS).toISOString(), row.id);
      }
      db.exec('COMMIT');
      return row ? get(row.id) : null;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function finish(
    id,
    { result = null, error = null, transient = false, deferred = false } = {},
    now = new Date()
  ) {
    const row = get(id);
    if (!row || row.status !== 'running') {
      return;
    }
    const retry = error && transient && row.attempts < 3;
    const delay = row.attempts === 1 ? 30 * 60000 : 2 * 3600000;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        'INSERT INTO pipeline_runs(job_id,kind,entity,historical,finished_at,duration_ms,ok) VALUES (?,?,?,?,?,?,?)'
      ).run(
        row.id,
        row.kind,
        row.entity,
        row.historical,
        now.toISOString(),
        Math.max(0, now.getTime() - Date.parse(row.started_at)),
        error ? 0 : 1
      );
      db.prepare(
        `UPDATE pipeline_jobs SET status = ?, result = ?, error = ?, finished_at = ?,
      available_at = ?, lease_until = NULL, attempts = attempts - ? WHERE id = ? AND status = 'running'`
      ).run(
        deferred ? 'pending' : error ? (retry ? 'pending' : 'failed') : 'ok',
        JSON.stringify(result, (key, value) =>
          [
            'resumo_json',
            'texto_completo',
            'dados',
            'itens',
            'resultados',
            'raw_response',
          ].includes(key)
            ? undefined
            : value
        ),
        error,
        now.toISOString(),
        new Date(now.getTime() + (deferred ? 10000 : retry ? delay : 0)).toISOString(),
        Number(deferred),
        id
      );
      if (
        !error &&
        !deferred &&
        db
          .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='pipeline_progress'")
          .get()
      ) {
        db.prepare('DELETE FROM pipeline_progress WHERE namespace=?').run(row.identity);
      }
      db.exec('COMMIT');
    } catch (failure) {
      db.exec('ROLLBACK');
      throw failure;
    }
  }
  function setMeta(key, value) {
    const serialized = JSON.stringify(value);
    db.prepare(
      `INSERT INTO pipeline_meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value
      WHERE value <> excluded.value`
    ).run(key, serialized);
  }
  function meta(key) {
    const row = db.prepare('SELECT value FROM pipeline_meta WHERE key = ?').get(key);
    return row ? JSON.parse(row.value) : null;
  }
  function status(now = new Date()) {
    const iso = now.toISOString();
    const waiting = db
      .prepare(
        `SELECT
          COALESCE(SUM(available_at > @iso), 0) AS retry,
          COALESCE(SUM(available_at <= @iso AND historical = 1), 0) AS historical_budget,
          COALESCE(SUM(available_at <= @iso AND historical = 0), 0) AS ready_recent
        FROM pipeline_jobs WHERE status = 'pending'`
      )
      .get({ iso });
    return {
      waiting: { ...waiting },
      counts: db
        .prepare('SELECT status, kind, COUNT(*) AS total FROM pipeline_jobs GROUP BY status, kind')
        .all(),
      active:
        db
          .prepare(
            "SELECT id, kind, entity, started_at FROM pipeline_jobs WHERE status = 'running'"
          )
          .get() || null,
      oldest_pending: db
        .prepare("SELECT MIN(created_at) AS at FROM pipeline_jobs WHERE status = 'pending'")
        .get().at,
      oldest_pending_recent: db
        .prepare(
          "SELECT MIN(created_at) AS at FROM pipeline_jobs WHERE status='pending' AND historical=0 AND available_at <= ?"
        )
        .get(iso).at,
      failures: db
        .prepare(
          `SELECT id, kind, entity, attempts, error, finished_at,
            EXISTS (SELECT 1 FROM pipeline_meta m WHERE m.key = 'manual_recovery:' || p.id)
              AS retomada_manual
          FROM pipeline_jobs p
          WHERE status = 'failed' AND NOT EXISTS (
            SELECT 1 FROM pipeline_jobs newer WHERE newer.kind=p.kind AND newer.entity=p.entity
              AND newer.id>p.id AND newer.status IN ('pending','running','ok','failed')
          ) ORDER BY id DESC LIMIT 10`
        )
        .all(),
      failure_counts: getFailureCounts(db),
      failure_counts_recentes: getFailureCounts(db, {
        desde: new Date(now.getTime() - JANELA_FALHAS_ATUAIS_MS).toISOString(),
      }),
      backup: meta('backup'),
    };
  }
  return { enqueue, claim, finish, get, meta, setMeta, status, db };
}
module.exports = { createQueue, ITEMS_JOB_CAP_MS };
