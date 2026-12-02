'use strict';

/**
 * Movimentos (transparencia_despesas_movimentos) e totais oficiais de execução
 * (transparencia_despesas_execucao) de cada empenho, lidos da página de detalhe do portal.
 * A gravação substitui tudo do empenho, então ler de novo não duplica.
 */

const { db } = require('./connection');

const SEM_LIMITE = -1;

const maisRecente = (movimentos, campo) =>
  movimentos
    .map(m => m[campo])
    .filter(Boolean)
    .sort()
    .at(-1) ?? null;

function gravarExecucao(despesaId, movimentos, totais) {
  db.prepare(
    `INSERT INTO transparencia_despesas_execucao
       (despesa_id, valor_empenhado, valor_liquidado, valor_pago, ultima_liquidacao, ultimo_pagamento,
        atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(despesa_id) DO UPDATE SET
       valor_empenhado = excluded.valor_empenhado, valor_liquidado = excluded.valor_liquidado,
       valor_pago = excluded.valor_pago, ultima_liquidacao = excluded.ultima_liquidacao,
       ultimo_pagamento = excluded.ultimo_pagamento, atualizado_em = CURRENT_TIMESTAMP`
  ).run(
    despesaId,
    totais?.empenhado ?? null,
    totais?.liquidado ?? null,
    totais?.pago ?? null,
    maisRecente(movimentos, 'data_liquidacao'),
    maisRecente(movimentos, 'data_pagamento')
  );
}

function substituirMovimentos(exercicio, empenho, { movimentos = [], totais = null } = {}) {
  if (!movimentos.length) {
    return 0;
  }
  const despesa = db
    .prepare('SELECT id FROM transparencia_despesas WHERE exercicio_orcamento = ? AND empenho = ?')
    .get(exercicio, empenho);
  if (!despesa) {
    return 0;
  }
  const insere = db.prepare(
    `INSERT INTO transparencia_despesas_movimentos
       (despesa_id, ordem, subempenho, tipo, data_empenho, valor_empenhado, data_liquidacao,
        valor_liquidado, data_pagamento, valor_pago)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  db.exec('SAVEPOINT movimentos_despesa');
  try {
    db.prepare('DELETE FROM transparencia_despesas_movimentos WHERE despesa_id = ?').run(
      despesa.id
    );
    for (const m of movimentos) {
      insere.run(
        despesa.id,
        m.ordem,
        m.subempenho ?? null,
        m.tipo ?? null,
        m.data_empenho ?? null,
        m.valor_empenhado ?? null,
        m.data_liquidacao ?? null,
        m.valor_liquidado ?? null,
        m.data_pagamento ?? null,
        m.valor_pago ?? null
      );
    }
    // Sem a linha oficial de totais não há execução conferida: nada de total nulo gravado.
    if (typeof totais?.pago === 'number') {
      gravarExecucao(despesa.id, movimentos, totais);
    } else {
      db.prepare('DELETE FROM transparencia_despesas_execucao WHERE despesa_id = ?').run(despesa.id);
    }
    db.exec('RELEASE movimentos_despesa');
  } catch (erro) {
    db.exec('ROLLBACK TO movimentos_despesa');
    db.exec('RELEASE movimentos_despesa');
    throw erro;
  }
  return movimentos.length;
}

function listarMovimentos(despesaId) {
  return db
    .prepare(
      `SELECT ordem, subempenho, tipo, data_empenho, valor_empenhado, data_liquidacao,
              valor_liquidado, data_pagamento, valor_pago
         FROM transparencia_despesas_movimentos WHERE despesa_id = ? ORDER BY ordem`
    )
    .all(despesaId);
}

function getExecucao(despesaId) {
  return (
    db
      .prepare('SELECT * FROM transparencia_despesas_execucao WHERE despesa_id = ?')
      .get(despesaId) ?? null
  );
}

function getExecucaoPorDespesas(ids) {
  if (!ids.length) {
    return new Map();
  }
  const linhas = db
    .prepare(
      `SELECT * FROM transparencia_despesas_execucao
        WHERE despesa_id IN (${ids.map(() => '?').join(',')})`
    )
    .all(...ids);
  return new Map(linhas.map(l => [l.despesa_id, l]));
}

// Todos os empenhos (EO, EE, EG) do exercício — pagamentos chegam depois do empenho, então a
// atualização relê o exercício inteiro, não só o que falta.
function listarParaAtualizar({ ano, cnpj = null, limite = SEM_LIMITE } = {}) {
  const alvo = cnpj ? String(cnpj).replace(/\D/g, '') : null;
  return db
    .prepare(
      `SELECT id, empenho, exercicio_orcamento, tipo
         FROM transparencia_despesas
        WHERE exercicio_orcamento = ? AND tipo IN ('EO', 'EE', 'EG')
          AND (? IS NULL OR credor_cnpj = ?)
        ORDER BY id
        LIMIT ?`
    )
    .all(ano, alvo, alvo, limite);
}

module.exports = {
  substituirMovimentos,
  listarMovimentos,
  getExecucao,
  getExecucaoPorDespesas,
  listarParaAtualizar,
};
