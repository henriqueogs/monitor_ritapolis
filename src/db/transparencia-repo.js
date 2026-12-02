'use strict';

/**
 * Repositório: dados do Portal da Transparência (SH3; origem em municipio.json, `portalTransparencia`).
 * Armazena despesas (empenhos/liquidações/pagamentos) e licitações do portal
 * de transparência, separados dos documentos coletados do site principal.
 */

const crypto = require('crypto');
const logger = require('../logger');
const { db } = require('./index');
const {
  SQL_SUM_ORDINARIO,
  SQL_SUM_ESTIMADO_GLOBAL,
  SQL_COUNT_ORDINARIO,
  SQL_COUNT_ESTIMADO_GLOBAL,
  SQL_SEM_ORDEM_PAGAMENTO,
  SQL_TIPO_ORDINARIO,
  sqlTipoOrdinario,
  sqlSemOrdemPagamento,
  TIPOS_EMPENHO,
  classificarTipoEmpenho,
} = require('../transparencia/tipo-empenho');
const { hasContentChanges } = require('../utils/persisted-content');
const { ensureDespesasMigracoes } = require('./transparencia-migracoes');
const {
  CLASSIFICACAO_SELECT,
  CLASSIFICACAO_JOIN,
  upsertClassificacaoDespesa,
  reclassificarDespesasPorIds,
  decorarDespesaComFinalidade,
  backfillClassificacoesDespesas,
} = require('./transparencia-classificacao-repo');
const { buildCredorChave } = require('../transparencia/credor-chave');
const {
  parseModalidadeDespesa,
  parseModalidadeEdital,
  parseProcessoLicitacaoRef,
  parseProcessoTitulo,
  vinculoDocumentoExato,
} = require('../licitacoes/modalidade');
const { sanitizeFtsQuery } = require('./fts-repo');

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

function ensureTransparenciaSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS transparencia_receitas (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      exercicio        INTEGER NOT NULL,
      codigo_receita   TEXT NOT NULL,
      nome_receita     TEXT,
      tipo_conta       TEXT,
      valor_previsto   REAL NOT NULL DEFAULT 0,
      coletado_em      TEXT DEFAULT CURRENT_TIMESTAMP,
      atualizado_em    TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (exercicio, codigo_receita)
    );
  `);

  db.exec('CREATE INDEX IF NOT EXISTS idx_transp_receitas_exercicio ON transparencia_receitas(exercicio);');

  db.exec(`
    CREATE TABLE IF NOT EXISTS transparencia_despesas (
      id                   INTEGER PRIMARY KEY AUTOINCREMENT,
      documento_id         INTEGER REFERENCES documentos(id) ON DELETE SET NULL,
      exercicio_orcamento  INTEGER NOT NULL,
      empenho              TEXT NOT NULL,
      tipo                 TEXT,
      data_empenho         TEXT,
      data_liquidacao      TEXT,
      data_pagamento       TEXT,
      credor_nome          TEXT,
      credor_cnpj          TEXT,
      valor                REAL NOT NULL DEFAULT 0,
      unidade              TEXT,
      funcao               TEXT,
      subfuncao            TEXT,
      programa             TEXT,
      projeto_atividade    TEXT,
      categoria_economica  TEXT,
      fonte_recurso        TEXT,
      historico            TEXT,
      licitacao_ref        TEXT,
      modalidade           TEXT,
      credor_cargo         TEXT,
      co_tce               TEXT,
      credor_chave         TEXT,
      dados_extras         TEXT,
      hash_despesa         TEXT NOT NULL,
      coletado_em          TEXT DEFAULT CURRENT_TIMESTAMP,
      atualizado_em        TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (exercicio_orcamento, empenho)
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS transparencia_coletas_log (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      fonte         TEXT NOT NULL DEFAULT 'portal_transparencia',
      tipo          TEXT NOT NULL,
      exercicio     INTEGER NOT NULL,
      mes           INTEGER,
      registros     INTEGER NOT NULL DEFAULT 0,
      novos         INTEGER NOT NULL DEFAULT 0,
      atualizados   INTEGER NOT NULL DEFAULT 0,
      status        TEXT NOT NULL DEFAULT 'ok',
      erro          TEXT,
      coletado_em   TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (tipo, exercicio, mes)
    );
  `);

  db.exec('CREATE INDEX IF NOT EXISTS idx_transp_despesas_exercicio ON transparencia_despesas(exercicio_orcamento);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_transp_despesas_empenho ON transparencia_despesas(empenho);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_transp_despesas_credor_cnpj ON transparencia_despesas(credor_cnpj);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_transp_despesas_data_empenho ON transparencia_despesas(data_empenho);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_transp_despesas_licitacao_ref ON transparencia_despesas(licitacao_ref);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_transp_despesas_documento_id ON transparencia_despesas(documento_id);');
  db.exec(`
    CREATE TABLE IF NOT EXISTS transparencia_despesas_classificacoes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      despesa_id INTEGER NOT NULL REFERENCES transparencia_despesas(id) ON DELETE CASCADE,
      classe_principal TEXT NOT NULL,
      subclasse TEXT,
      marcadores_json TEXT,
      confianca REAL NOT NULL DEFAULT 0,
      evidencias_json TEXT NOT NULL,
      versao TEXT NOT NULL,
      criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
      atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (despesa_id)
    );
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_transp_classif_classe ON transparencia_despesas_classificacoes(classe_principal);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_transp_classif_versao ON transparencia_despesas_classificacoes(versao);');
}

ensureTransparenciaSchema();
ensureDespesasMigracoes();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function hashDespesa(exercicioOrcamento, empenho) {
  return crypto
    .createHash('sha256')
    .update(`${exercicioOrcamento}|${empenho}`)
    .digest('hex')
    .slice(0, 16);
}

function extractCnpj(credorStr) {
  const m = String(credorStr || '').match(/CNPJ:\s*([\d./-]+)/i);
  if (!m) {return null;}
  return m[1].replace(/\D/g, '');
}

function extractCredorNome(credorStr) {
  const m = String(credorStr || '').match(/^(.+?)\s*[-–]\s*CPF\/CNPJ:/i);
  return m ? m[1].trim() : (credorStr || null);
}

/**
 * Nunca expõe como origem um documento legado cuja modalidade não coincide
 * exatamente com a modalidade declarada no empenho. O vínculo bruto fica no
 * banco para auditoria/reconciliação, mas não atravessa a API pública.
 */
function ocultarVinculoDocumentoInexato(despesa) {
  if (!despesa?.documento_id) {
    return despesa;
  }
  if (vinculoDocumentoExato(despesa.modalidade, despesa.documento_titulo, despesa.licitacao_ref)) {
    return despesa;
  }
  return {
    ...despesa,
    documento_id: null,
    documento_titulo: null,
    documento_numero: null,
  };
}

// ---------------------------------------------------------------------------
// Upsert de despesa
// ---------------------------------------------------------------------------

const upsertDespesaStmt = db.prepare(`
  INSERT INTO transparencia_despesas (
    exercicio_orcamento, empenho, tipo,
    data_empenho, data_liquidacao, data_pagamento,
    credor_nome, credor_cnpj, valor,
    unidade, funcao, subfuncao, programa, projeto_atividade,
    categoria_economica, fonte_recurso, historico,
    licitacao_ref, modalidade, credor_cargo, co_tce, credor_chave,
    dados_extras, hash_despesa
  ) VALUES (
    @exercicio_orcamento, @empenho, @tipo,
    @data_empenho, @data_liquidacao, @data_pagamento,
    @credor_nome, @credor_cnpj, @valor,
    @unidade, @funcao, @subfuncao, @programa, @projeto_atividade,
    @categoria_economica, @fonte_recurso, @historico,
    @licitacao_ref, @modalidade, @credor_cargo, @co_tce, @credor_chave,
    @dados_extras, @hash_despesa
  )
  ON CONFLICT (exercicio_orcamento, empenho) DO UPDATE SET
    tipo               = excluded.tipo,
    data_empenho       = excluded.data_empenho,
    data_liquidacao    = excluded.data_liquidacao,
    data_pagamento     = excluded.data_pagamento,
    credor_nome        = excluded.credor_nome,
    credor_cnpj        = excluded.credor_cnpj,
    valor              = excluded.valor,
    unidade            = excluded.unidade,
    funcao             = excluded.funcao,
    subfuncao          = excluded.subfuncao,
    programa           = excluded.programa,
    projeto_atividade  = excluded.projeto_atividade,
    categoria_economica= excluded.categoria_economica,
    fonte_recurso      = excluded.fonte_recurso,
    historico          = excluded.historico,
    licitacao_ref      = excluded.licitacao_ref,
    modalidade         = excluded.modalidade,
    credor_cargo       = excluded.credor_cargo,
    co_tce             = excluded.co_tce,
    credor_chave       = excluded.credor_chave,
    dados_extras       = excluded.dados_extras,
    hash_despesa       = excluded.hash_despesa,
    atualizado_em      = CURRENT_TIMESTAMP
`);

/**
 * Converte um item `dadosPrincipais` da API SH3 para o formato do repositório
 * e salva/atualiza no banco.
 * @returns {'inserted'|'updated'}
 */
function upsertDespesa(dadosPrincipais) {
  const p = dadosPrincipais;
  const exercicio = Number(p.exercicio);
  const empenho = String(p.empenho || '').trim();
  if (!exercicio || !empenho) {return null;}

  const credorRaw = p.credor || '';
  const credorNome = extractCredorNome(credorRaw);
  const credorCnpj = extractCnpj(credorRaw);
  const hash = hashDespesa(exercicio, empenho);

  const existing = db.prepare(
    'SELECT * FROM transparencia_despesas WHERE exercicio_orcamento = ? AND empenho = ?'
  ).get(exercicio, empenho);

  const payload = {
    exercicio_orcamento: exercicio,
    empenho,
    tipo: p.tipo || null,
    data_empenho: p.dataDoEmpenho || null,
    data_liquidacao: p.dataDeLiquidacao || null,
    data_pagamento: p.dataDePagamento || null,
    credor_nome: credorNome,
    credor_cnpj: credorCnpj,
    valor: Number(p.valor) || 0,
    unidade: p.unidade || null,
    funcao: p.funcao || null,
    subfuncao: p.subfuncao || null,
    programa: p.programa || null,
    projeto_atividade: p.projetoAtividade || null,
    categoria_economica: p.categoriaEconomica || null,
    fonte_recurso: p.fonteDeRecurso || null,
    historico: p.historico || null,
    licitacao_ref: p.licitacao || null,
    modalidade: p.modalidade || null,
    credor_cargo: String(p.cargo || '').trim() || null,
    co_tce: String(p.coTce || '').trim() || null,
    credor_chave: buildCredorChave({ cnpj: credorCnpj, nome: credorNome }),
    dados_extras: JSON.stringify(p),
    hash_despesa: hash,
  };
  // The identity hash does not describe content. Compare every persisted field
  // before the UPSERT, avoiding even AUTOINCREMENT/FTS writes for identical data.
  if (!hasContentChanges(existing, payload)) {
    return 'unchanged';
  }
  upsertDespesaStmt.run(payload);

  const despesaPersistida = db.prepare(
    'SELECT * FROM transparencia_despesas WHERE exercicio_orcamento = ? AND empenho = ?'
  ).get(exercicio, empenho);
  upsertClassificacaoDespesa(despesaPersistida);

  return existing ? 'updated' : 'inserted';
}

// ---------------------------------------------------------------------------
// Crosswalk: vincular despesa → documento
// ---------------------------------------------------------------------------

/**
 * Índice de editais por chave de modalidade "tipo|numero|ano" → documento_id.
 * A chave vem de parseModalidadeEdital sobre o título (a modalidade, não o
 * número do processo). Construído uma vez por execução do crosswalk.
 *
 * Quando duas ou mais licitações têm a mesma chave (mesmo tipo+número+ano —
 * raro mas acontece, ex: Pregão 032/2023 usado por dois processos
 * diferentes), `indice` guarda o de menor id (fallback histórico) e
 * `colisoes` guarda TODOS os candidatos na ordem em que apareceram, pra
 * quem for vincular uma despesa poder tentar desempatar por CNPJ do
 * vencedor antes de cair no fallback.
 */
function construirIndiceEditaisPorModalidade() {
  const editais = db
    .prepare(
      "SELECT id, titulo FROM documentos WHERE tipo = 'edital' OR tipo = 'publicacao_extrato' ORDER BY id ASC"
    )
    .all();

  const indice = new Map();
  const colisoes = new Map();
  for (const edital of editais) {
    const mod = parseModalidadeEdital(edital.titulo);
    if (!mod || mod.numero === null) {
      continue;
    }
    const chave = `${mod.tipo}|${mod.numero}|${mod.ano}`;
    if (!indice.has(chave)) {
      indice.set(chave, edital.id);
      colisoes.set(chave, [edital.id]);
    } else {
      colisoes.get(chave).push(edital.id);
      logger.warn('crosswalk: colisao de modalidade entre documentos', {
        chave,
        documento_mantido: indice.get(chave),
        documento_ignorado: edital.id,
      });
    }
  }
  return { indice, colisoes };
}

function normalizarCnpj(valor) {
  const digitos = String(valor || '').replace(/\D/g, '');
  return digitos.length === 14 ? digitos : null;
}

/**
 * Entre os candidatos de uma chave colidida, acha o único cujo CNPJ do
 * vencedor (extraído do próprio documento, não derivado do crosswalk —
 * por isso o filtro `origem != 'portal_transparencia'`, que seria
 * circular) bate com o CNPJ do credor da despesa. Retorna null quando
 * não há match seguro (nenhum ou mais de um candidato bate).
 */
function desempatarPorCnpjVencedor(candidatos, credorCnpj) {
  const cnpjDespesa = normalizarCnpj(credorCnpj);
  if (!cnpjDespesa || candidatos.length < 2) {
    return null;
  }

  const placeholders = candidatos.map(() => '?').join(',');
  const linhas = db.prepare(`
    SELECT documento_id, vencedor_cnpj FROM licitacoes_detalhes
    WHERE documento_id IN (${placeholders}) AND origem != 'portal_transparencia'
  `).all(...candidatos);

  const bateram = linhas.filter((l) => normalizarCnpj(l.vencedor_cnpj) === cnpjDespesa);
  return bateram.length === 1 ? bateram[0].documento_id : null;
}

/**
 * Índice "numero|ano" do processo (título "Processo 0111/2025 - ...") → documento_id. Processo
 * repetido entre documentos fica ambíguo (null) e não vincula.
 */
function construirIndiceProcessos() {
  const indice = new Map();
  const titulos = db
    .prepare("SELECT id, titulo FROM documentos WHERE titulo LIKE 'Processo %' ORDER BY id ASC")
    .all();
  for (const doc of titulos) {
    const proc = parseProcessoTitulo(doc.titulo);
    if (!proc) {
      continue;
    }
    const chave = `${proc.numero}|${proc.ano}`;
    indice.set(chave, indice.has(chave) ? null : doc.id);
  }
  return indice;
}

/**
 * Documento de origem de uma despesa. O número do processo (licitacao_ref) manda: numa adesão a
 * modalidade traz o número da ata de outro órgão, que coincide com adesões da Prefeitura de
 * outro processo. Só sem processo cai na modalidade exata (tipo + número + ano).
 */
function documentoDaDespesa(desp, { processos, indice, colisoes }) {
  const proc = parseProcessoLicitacaoRef(desp.licitacao_ref);
  if (proc) {
    return processos.get(`${proc.numero}|${proc.ano}`) ?? null;
  }
  const mod = parseModalidadeDespesa(desp.modalidade);
  if (!mod || mod.numero === null) {
    return null;
  }
  const chave = `${mod.tipo}|${mod.numero}|${mod.ano}`;
  const candidatos = colisoes.get(chave);
  const desempate =
    candidatos && candidatos.length > 1 ? desempatarPorCnpjVencedor(candidatos, desp.credor_cnpj) : null;
  return desempate || indice.get(chave) || null;
}

/**
 * Vincula despesas ao edital correspondente por correspondência EXATA de
 * modalidade (tipo + número + ano). Substitui o match por LIKE de número solto,
 * que casava o número da modalidade com o número do processo e ignorava o tipo.
 *
 * Também remove vínculos legados sem candidato exato: se nenhum documento no
 * sistema tem a modalidade declarada, um documento_id preexistente não pode
 * ser exato e é limpo (NULL) em vez de ficar apontando para outro processo.
 *
 * @param {{ relink?: boolean }} [opcoes] relink=true reavalia TODAS as despesas
 *   (limpa documento_id derivado e reconstrói) — usado para corrigir links antigos.
 * @returns {number} quantidade de vínculos criados, corrigidos ou removidos
 */
function crosswalkDespesasDocumentos({ relink = false } = {}) {
  if (relink) {
    db.prepare('UPDATE transparencia_despesas SET documento_id = NULL WHERE documento_id IS NOT NULL').run();
  } else {
    db.prepare(
      "UPDATE transparencia_despesas SET documento_id = NULL, atualizado_em = CURRENT_TIMESTAMP WHERE documento_id IS NOT NULL AND (modalidade IS NULL OR TRIM(modalidade) = '') AND (licitacao_ref IS NULL OR TRIM(licitacao_ref) = '')"
    ).run();
  }

  const pendentes = db
    .prepare(
      `SELECT id, documento_id, modalidade, licitacao_ref, credor_cnpj FROM transparencia_despesas
        WHERE (modalidade IS NOT NULL AND modalidade != '')
           OR (licitacao_ref IS NOT NULL AND TRIM(licitacao_ref) != '')`
    )
    .all();

  const indices = { ...construirIndiceEditaisPorModalidade(), processos: construirIndiceProcessos() };
  const update = db.prepare(
    'UPDATE transparencia_despesas SET documento_id = ?, atualizado_em = CURRENT_TIMESTAMP WHERE id = ?'
  );
  const limpar = db.prepare(
    'UPDATE transparencia_despesas SET documento_id = NULL, atualizado_em = CURRENT_TIMESTAMP WHERE id = ?'
  );

  let vinculados = 0;
  const idsVinculados = [];
  for (const desp of pendentes) {
    const documentoId = documentoDaDespesa(desp, indices);
    // No modo normal, corrige também vínculos legados que apontam para outro
    // processo. No modo relink, ausência de correspondência permanece nula.
    if (documentoId) {
      if (desp.documento_id !== documentoId) {
        update.run(documentoId, desp.id);
        vinculados += 1;
        idsVinculados.push(desp.id);
      }
    } else if (desp.documento_id !== null) {
      // Nenhum documento no sistema tem essa modalidade exata: o vínculo
      // existente não pode ser exato e é lixo legado do crosswalk por LIKE.
      limpar.run(desp.id);
      vinculados += 1;
      idsVinculados.push(desp.id);
    }
  }

  reclassificarDespesasPorIds(idsVinculados);

  return vinculados;
}

// ---------------------------------------------------------------------------
// Enriquecimento de licitacoes_detalhes com dados reais de empenho
// ---------------------------------------------------------------------------

/**
 * Para cada documento vinculado SEM vencedor, identifica o provável vencedor: o
 * credor com maior valor de empenho ORDINÁRIO (OP e EE/EG não decidem) em
 * vínculos exatos com o documento.
 *
 * NÃO grava valor_final: soma de empenho é gasto empenhado, não valor
 * homologado — gravá-lo contaminava alertas, IA e totais de "licitado". O
 * rótulo `empenho_agregado` fica em origem_detalhe para auditoria.
 * @returns {number} quantidade de detalhes enriquecidos
 */
/**
 * Vencedor que só existia por causa de um vínculo empenho→documento (origem_detalhe
 * 'empenho_agregado') e cujo vínculo deixou de existir (ex.: corrigido pelo número do processo)
 * é apagado; o preenchimento a seguir pode gravar o vencedor certo. Vencedor de outra origem
 * (IA, contrato, PNCP) não é tocado.
 */
function limparVencedoresDerivadosOrfaos(candidatos) {
  const vigentes = new Set(
    candidatos.map((c) => `${c.documento_id}|${normalizarCnpj(c.credor_cnpj)}`)
  );
  const derivados = db.prepare(`
    SELECT documento_id, vencedor_cnpj FROM licitacoes_detalhes
    WHERE vencedor_cnpj IS NOT NULL AND origem = 'portal_transparencia'
      AND origem_detalhe = 'empenho_agregado'
  `).all();
  const limpar = db.prepare(`
    UPDATE licitacoes_detalhes SET vencedor_nome = NULL, vencedor_cnpj = NULL,
           atualizado_em = CURRENT_TIMESTAMP
    WHERE documento_id = ?
  `);
  for (const d of derivados) {
    if (!vigentes.has(`${d.documento_id}|${normalizarCnpj(d.vencedor_cnpj)}`)) {
      limpar.run(d.documento_id);
    }
  }
}

function enriquecerDetalhesComEmpenhos() {
  const candidatos = db.prepare(`
    SELECT
      td.documento_id, td.credor_nome, td.credor_cnpj, td.valor, td.modalidade, td.licitacao_ref,
      d.titulo AS documento_titulo
    FROM transparencia_despesas td
    JOIN documentos d ON d.id = td.documento_id
    WHERE td.documento_id IS NOT NULL
      AND td.credor_cnpj IS NOT NULL
      AND td.credor_cnpj != ''
      AND ${sqlTipoOrdinario('td')}
      AND td.tipo NOT LIKE '%INSS%'
      AND td.tipo NOT LIKE '%Extra%'
  `).all().filter((c) => vinculoDocumentoExato(c.modalidade, c.documento_titulo, c.licitacao_ref));

  limparVencedoresDerivadosOrfaos(candidatos);

  // Soma por (documento, credor) e mantém só o credor de maior valor por documento
  const porCredor = new Map();
  for (const c of candidatos) {
    const chave = `${c.documento_id}|${c.credor_cnpj}`;
    const atual = porCredor.get(chave) || { ...c, valor_total: 0 };
    atual.valor_total += Number(c.valor) || 0;
    porCredor.set(chave, atual);
  }
  const melhorPorDoc = new Map();
  for (const g of porCredor.values()) {
    const melhor = melhorPorDoc.get(g.documento_id);
    if (!melhor || g.valor_total > melhor.valor_total) {melhorPorDoc.set(g.documento_id, g);}
  }

  const buscarAtual = db.prepare('SELECT vencedor_cnpj FROM licitacoes_detalhes WHERE documento_id = ?');
  const gravar = db.prepare(`
    UPDATE licitacoes_detalhes
    SET vencedor_nome = @nome,
        vencedor_cnpj = @cnpj,
        -- origem/origem_detalhe descrevem o valor_final: só mudam quando ele não existe;
        -- com valor legítimo (IA, contrato) a origem é preservada e o vencedor é anotado.
        origem = CASE WHEN valor_final IS NULL THEN 'portal_transparencia' ELSE origem END,
        origem_detalhe = CASE WHEN valor_final IS NULL THEN 'empenho_agregado'
                              ELSE TRIM(IFNULL(origem_detalhe, '') || ' | vencedor_empenho_agregado') END,
        atualizado_em = CURRENT_TIMESTAMP
    WHERE documento_id = @docId AND vencedor_cnpj IS NULL
      -- Resultado do PNCP (src/db/pncp-resultados-repo.js): vencedor null ali é decisão
      -- (vários fornecedores ou documento não canônico), não falta de dado.
      AND IFNULL(origem_detalhe, '') NOT LIKE 'pncp_resultados%'
  `);

  let enriquecidos = 0;
  for (const [docId, grupo] of melhorPorDoc) {
    const atual = buscarAtual.get(docId);
    // Nunca substitui vencedor existente nem cria detalhe novo (sem linha, nada a enriquecer).
    if (!atual || atual.vencedor_cnpj) {continue;}
    enriquecidos += Number(gravar.run({ docId, nome: grupo.credor_nome, cnpj: grupo.credor_cnpj }).changes);
  }

  return enriquecidos;
}

// ---------------------------------------------------------------------------
// Upsert de receita (orçamento anual previsto)
// ---------------------------------------------------------------------------

const upsertReceitaStmt = db.prepare(`
  INSERT INTO transparencia_receitas (exercicio, codigo_receita, nome_receita, tipo_conta, valor_previsto)
  VALUES (@exercicio, @codigo_receita, @nome_receita, @tipo_conta, @valor_previsto)
  ON CONFLICT (exercicio, codigo_receita) DO UPDATE SET
    nome_receita   = excluded.nome_receita,
    tipo_conta     = excluded.tipo_conta,
    valor_previsto = excluded.valor_previsto,
    atualizado_em  = CURRENT_TIMESTAMP
`);

/**
 * Salva um item da API orcamento_anual_de_receita.
 * @param {number} exercicio
 * @param {{ codigoDaReceita, nomeReceita, tipoDeContaDaReceita, valor }} item
 * @returns {'inserted'|'updated'}
 */
function upsertReceita(exercicio, item) {
  const existing = db.prepare(
    'SELECT * FROM transparencia_receitas WHERE exercicio = ? AND codigo_receita = ?'
  ).get(exercicio, item.codigoDaReceita);

  const payload = {
    exercicio,
    codigo_receita: item.codigoDaReceita,
    nome_receita: item.nomeReceita || null,
    tipo_conta: item.tipoDeContaDaReceita || null,
    valor_previsto: Number(item.valor) || 0,
  };
  if (!hasContentChanges(existing, payload)) {
    return 'unchanged';
  }
  upsertReceitaStmt.run(payload);

  return existing ? 'updated' : 'inserted';
}

/**
 * Retorna o orçamento previsto de receitas agrupado por exercício.
 * Soma apenas categorias de nível 1 (X.0.0.0.00.0.0) para evitar dupla contagem
 * da hierarquia sintética/analítica. Nível 1 = totalização correta do orçamento.
 */
function getReceitasPorAno() {
  return db.prepare(`
    SELECT
      exercicio,
      SUM(valor_previsto)  AS valor_total_previsto,
      COUNT(*)             AS n_categorias,
      MIN(coletado_em)     AS coletado_em
    FROM transparencia_receitas
    WHERE codigo_receita GLOB '[0-9].0.0.0.00.0.0'
    GROUP BY exercicio
    ORDER BY exercicio DESC
  `).all();
}

/**
 * Detalhes de receita de um exercício — apenas categorias sintéticas de nível 1 e 2.
 */
function getReceitasDetalheExercicio(exercicio) {
  return db.prepare(`
    SELECT codigo_receita, nome_receita, tipo_conta, valor_previsto
    FROM transparencia_receitas
    WHERE exercicio = ?
      AND (
        -- Nível 1: X.0.0.0.00.0.0
        codigo_receita GLOB '[0-9].0.0.0.00.0.0'
        OR
        -- Nível 2: X.X.0.0.00.0.0
        codigo_receita GLOB '[0-9].[0-9].0.0.00.0.0'
      )
    ORDER BY codigo_receita
  `).all(exercicio);
}

// ---------------------------------------------------------------------------
// Log de coleta
// ---------------------------------------------------------------------------

// Sentinela para "log do ano inteiro" (sem filtro de mês)
const MES_ANO_INTEIRO = -1;

function upsertColetaLog({ tipo, exercicio, mes, registros, novos, atualizados, status, erro }) {
  const mesVal = mes ?? MES_ANO_INTEIRO;
  db.prepare(`
    INSERT INTO transparencia_coletas_log (tipo, exercicio, mes, registros, novos, atualizados, status, erro)
    VALUES (@tipo, @exercicio, @mes, @registros, @novos, @atualizados, @status, @erro)
    ON CONFLICT (tipo, exercicio, mes) DO UPDATE SET
      registros   = excluded.registros,
      novos       = excluded.novos,
      atualizados = excluded.atualizados,
      status      = excluded.status,
      erro        = excluded.erro,
      coletado_em = CURRENT_TIMESTAMP
  `).run({ tipo, exercicio, mes: mesVal, registros, novos, atualizados, status, erro: erro ?? null });
}

function getColetaLog(tipo, exercicio, mes) {
  const mesVal = mes ?? MES_ANO_INTEIRO;
  return db.prepare(
    'SELECT * FROM transparencia_coletas_log WHERE tipo = ? AND exercicio = ? AND mes = ?'
  ).get(tipo, exercicio, mesVal);
}

// ---------------------------------------------------------------------------
// Consultas de suporte ao frontend / API
// ---------------------------------------------------------------------------

function getDespesasPorDocumento(documentoId) {
  return db.prepare(`
    SELECT td.id, td.exercicio_orcamento, td.empenho, td.tipo,
           td.data_empenho, td.data_liquidacao, td.data_pagamento,
           td.credor_nome, td.credor_cnpj, td.valor,
           td.historico, td.licitacao_ref, td.modalidade,
           d.titulo AS documento_titulo, d.numero AS documento_numero,
           ${CLASSIFICACAO_SELECT}
    FROM transparencia_despesas td
    ${CLASSIFICACAO_JOIN}
    JOIN documentos d ON d.id = td.documento_id
    WHERE td.documento_id = ?
    ORDER BY td.data_empenho ASC
  `).all(documentoId)
    .filter((despesa) => vinculoDocumentoExato(despesa.modalidade, despesa.documento_titulo, despesa.licitacao_ref))
    .map(decorarDespesaComFinalidade);
}

function somarValor(lista) {
  return Math.round(lista.reduce((total, empenho) => total + (Number(empenho.valor) || 0), 0) * 100) / 100;
}

/**
 * valor_empenhado = só ordinário; estimativo/global à parte; OP (pagamento) fora —
 * mesma convenção de painel, gastos e credores.
 */
function getResumoFinanceiroPorDocumento(documentoId) {
  const empenhos = getDespesasPorDocumento(documentoId);
  const porTipo = (tipo) => empenhos.filter((e) => classificarTipoEmpenho(e.tipo) === tipo);
  const ordinarios = porTipo(TIPOS_EMPENHO.ORDINARIO);
  const estimadoGlobal = [...porTipo(TIPOS_EMPENHO.ESTIMADO), ...porTipo(TIPOS_EMPENHO.GLOBAL)];
  return {
    n_empenhos: ordinarios.length,
    valor_empenhado: somarValor(ordinarios),
    valor_estimado_global: somarValor(estimadoGlobal),
    primeiro_empenho: empenhos.map((e) => e.data_empenho).filter(Boolean).sort()[0] || null,
    ultimo_pagamento: empenhos.map((e) => e.data_pagamento).filter(Boolean).sort().slice(-1)[0] || null,
    credores_cnpj: [...new Set(empenhos.map((e) => e.credor_cnpj).filter(Boolean))].join(',') || null,
  };
}

function getResumoAnual(exercicio) {
  return db.prepare(`
    SELECT
      COUNT(*) as n_empenhos,
      SUM(valor) as valor_total,
      COUNT(DISTINCT credor_cnpj) as n_credores,
      COUNT(DISTINCT documento_id) as n_licitacoes_vinculadas
    FROM transparencia_despesas
    WHERE exercicio_orcamento = ?
  `).get(exercicio);
}

/**
 * Visão geral para o painel de transparência.
 * `exercicio` (int) ou `exercicios` (int[], p/ mandato) escopam
 * total/topCredores/ultimosEmpenhos/tiposEmpenho; porAno/logs/receitas ficam
 * sempre completos — alimentam o seletor de período.
 */
function getPainelResumo({ exercicio, exercicios } = {}) {
  const lista = (Array.isArray(exercicios) ? exercicios : [exercicio])
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
  const temFiltro = lista.length > 0;
  const placeholders = lista.map(() => '?').join(', ');
  const whereExercicio = temFiltro ? `WHERE exercicio_orcamento IN (${placeholders})` : '';
  const paramsExercicio = lista;

  // Convenção única (igual a credores e gastos): valor_total = só empenho
  // ORDINÁRIO; EE/EG (estimativa/parcelas futuras) em valor_estimado_global;
  // OP (caixa — paga empenho, inclusive restos a pagar) nunca entra.
  // valor_empenhado = EO + EE + EG (sem OP) é a base orçamentária da % de
  // execução da LOA (previsto × empenhado).
  const porAno = db.prepare(`
    SELECT
      exercicio_orcamento            AS exercicio,
      ${SQL_COUNT_ORDINARIO}          AS n_empenhos,
      ${SQL_COUNT_ESTIMADO_GLOBAL}    AS n_empenhos_estimado_global,
      ${SQL_SUM_ORDINARIO}            AS valor_total,
      ${SQL_SUM_ESTIMADO_GLOBAL}      AS valor_estimado_global,
      ROUND(SUM(CASE WHEN ${SQL_SEM_ORDEM_PAGAMENTO} THEN valor ELSE 0 END), 2) AS valor_empenhado,
      COUNT(DISTINCT credor_cnpj)    AS n_credores,
      COUNT(DISTINCT CASE WHEN ${SQL_TIPO_ORDINARIO} THEN documento_id END) AS n_vinculados,
      SUM(CASE WHEN ${SQL_TIPO_ORDINARIO} AND documento_id IS NOT NULL THEN 1 ELSE 0 END) AS n_empenhos_vinculados,
      MIN(data_empenho)              AS primeiro_empenho,
      MAX(data_empenho)              AS ultimo_empenho
    FROM transparencia_despesas
    GROUP BY exercicio_orcamento
    ORDER BY exercicio_orcamento DESC
  `).all();

  const total = db.prepare(`
    SELECT
      ${SQL_COUNT_ORDINARIO}          AS n_empenhos,
      ${SQL_COUNT_ESTIMADO_GLOBAL}    AS n_empenhos_estimado_global,
      ${SQL_SUM_ORDINARIO}            AS valor_total,
      ${SQL_SUM_ESTIMADO_GLOBAL}      AS valor_estimado_global,
      COUNT(DISTINCT credor_cnpj)    AS n_credores,
      COUNT(DISTINCT CASE WHEN ${SQL_TIPO_ORDINARIO} THEN documento_id END) AS n_licitacoes_vinculadas,
      SUM(CASE WHEN ${SQL_TIPO_ORDINARIO} AND documento_id IS NOT NULL THEN 1 ELSE 0 END) AS n_empenhos_vinculados
    FROM transparencia_despesas
    ${whereExercicio ? `${whereExercicio} AND ${SQL_SEM_ORDEM_PAGAMENTO}` : `WHERE ${SQL_SEM_ORDEM_PAGAMENTO}`}
  `).get(...paramsExercicio);

  const topCredores = db.prepare(`
    SELECT
      MAX(credor_nome) AS credor_nome,
      credor_cnpj,
      ${SQL_COUNT_ORDINARIO} AS n_empenhos,
      ${SQL_SUM_ORDINARIO}   AS valor_total,
      ${SQL_SUM_ESTIMADO_GLOBAL} AS valor_estimado_global,
      MIN(exercicio_orcamento) AS primeiro_exercicio,
      MAX(exercicio_orcamento) AS ultimo_exercicio
    FROM transparencia_despesas
    WHERE credor_cnpj IS NOT NULL AND credor_cnpj != ''
      AND ${SQL_SEM_ORDEM_PAGAMENTO}
      AND UPPER(COALESCE(credor_nome, '')) NOT LIKE '%FOLHA%PAGAMENTO%'
      AND UPPER(COALESCE(credor_nome, '')) NOT LIKE '%PAGAMENTO%FOLHA%'
      AND UPPER(COALESCE(credor_nome, '')) NOT LIKE '%13%SALARIO%'
      ${temFiltro ? `AND exercicio_orcamento IN (${placeholders})` : ''}
    GROUP BY credor_cnpj
    ORDER BY valor_total DESC
    LIMIT 20
  `).all(...paramsExercicio);

  const ultimosEmpenhos = db.prepare(`
    SELECT
      td.id, td.exercicio_orcamento, td.empenho, td.tipo,
      td.data_empenho, td.credor_nome, td.credor_cnpj, td.credor_chave,
      td.valor, td.historico, td.modalidade, td.licitacao_ref,
      td.documento_id,
      d.titulo AS documento_titulo, d.numero AS documento_numero,
      ${CLASSIFICACAO_SELECT}
    FROM transparencia_despesas td
    ${CLASSIFICACAO_JOIN}
    LEFT JOIN documentos d ON d.id = td.documento_id
    WHERE td.data_empenho IS NOT NULL
      ${temFiltro ? `AND td.exercicio_orcamento IN (${placeholders})` : ''}
    ORDER BY td.data_empenho DESC, td.id DESC
    LIMIT 20
    `).all(...paramsExercicio)
      .map(ocultarVinculoDocumentoInexato)
      .map(decorarDespesaComFinalidade);

  const logs = db.prepare(`
    SELECT exercicio, registros, novos, atualizados, status, erro, coletado_em
    FROM transparencia_coletas_log
    ORDER BY exercicio DESC
  `).all();

  const tiposEmpenho = db.prepare(`
    SELECT tipo, COUNT(*) AS n, ROUND(SUM(valor), 2) AS valor
    FROM transparencia_despesas
    ${whereExercicio}
    GROUP BY tipo
    ORDER BY valor DESC
  `).all(...paramsExercicio);

  const finalidadesEmpenho = db.prepare(`
    SELECT tdc.classe_principal, COUNT(*) AS n, ROUND(SUM(td.valor), 2) AS valor
    FROM transparencia_despesas td
    JOIN transparencia_despesas_classificacoes tdc ON tdc.despesa_id = td.id
    ${whereExercicio ? `${whereExercicio} AND ${SQL_TIPO_ORDINARIO}` : `WHERE ${SQL_TIPO_ORDINARIO}`}
    GROUP BY tdc.classe_principal
    ORDER BY valor DESC
  `).all(...paramsExercicio);

  // Receitas previstas — cruzar com despesas executadas por exercício
  const receitasPorAno = getReceitasPorAno();
  // Mapear receitas por exercício para lookup rápido
  const receitasMap = new Map(receitasPorAno.map((r) => [r.exercicio, r.valor_total_previsto]));
  // Enriquecer porAno com valor previsto de receita (null se ainda não coletado)
  const porAnoComReceita = porAno.map((row) => ({
    ...row,
    valor_receita_previsto: receitasMap.get(row.exercicio) ?? null,
  }));

  return { total, porAno: porAnoComReceita, topCredores, ultimosEmpenhos, logs, tiposEmpenho, finalidadesEmpenho, receitasPorAno };
}

/**
 * Fila de pagamentos: empenhos liquidados (dever de pagar reconhecido) que
 * ainda não têm data de pagamento — "quem está esperando receber". Exclui
 * ordens de pagamento (extra-orçamentárias, ex: INSS retido). Mais antigos
 * primeiro: quanto mais tempo liquidado sem pagar, mais relevante.
 */
const LIMITE_MAX_FILA = 200;

function getFilaPagamentos({ exercicio, limite = LIMITE_MAX_FILA } = {}) {
  const filters = [
    "tipo NOT LIKE 'OP%'",
    "IFNULL(data_liquidacao, '') <> ''",
    "IFNULL(data_pagamento, '') = ''",
  ];
  const params = [];
  if (exercicio) {
    filters.push('exercicio_orcamento = ?');
    params.push(Number(exercicio));
  }
  const where = `WHERE ${filters.join(' AND ')}`;

  const resumo = db.prepare(`
    SELECT COUNT(*) AS n_total, ROUND(IFNULL(SUM(valor), 0), 2) AS valor_total,
           MIN(data_liquidacao) AS liquidacao_mais_antiga
    FROM transparencia_despesas
    ${where}
  `).get(...params);

  const itens = db.prepare(`
    SELECT id, exercicio_orcamento, empenho, credor_nome, credor_cnpj, valor,
           data_empenho, data_liquidacao, funcao, documento_id
    FROM transparencia_despesas
    ${where}
    ORDER BY date(data_liquidacao) ASC, id ASC
    LIMIT ?
  `).all(...params, Math.min(Math.max(Number(limite) || LIMITE_MAX_FILA, 1), LIMITE_MAX_FILA));

  return { resumo, itens };
}

/**
 * Lista paginada de despesas com filtros opcionais.
 */
const LIMITE_MAX_DESPESAS = 100;

function getDespesas({
  exercicio,
  exercicios,
  credor_cnpj,
  documento_id,
  categoriaPrefixos,
  finalidade,
  q,
  pagina = 1,
  limite = 50,
} = {}) {
  const filters = [];
  const params = [];
  const listaExercicios = (Array.isArray(exercicios) ? exercicios : [])
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);

  if (listaExercicios.length) {
    filters.push(`td.exercicio_orcamento IN (${listaExercicios.map(() => '?').join(', ')})`);
    params.push(...listaExercicios);
  } else if (exercicio) { filters.push('td.exercicio_orcamento = ?'); params.push(Number(exercicio)); }
  // Aceita CNPJ (idêntico à chave PJ) ou chave 'pf-…' — perfil PF reusa a rota
  if (credor_cnpj) { filters.push('td.credor_chave = ?'); params.push(credor_cnpj); }
  if (documento_id) { filters.push('td.documento_id = ?'); params.push(Number(documento_id)); }
  if (categoriaPrefixos?.length) {
    filters.push(`(${categoriaPrefixos.map(() => 'td.categoria_economica LIKE ?').join(' OR ')})`);
    params.push(...categoriaPrefixos.map((p) => `${p}%`));
  }
  if (finalidade) {
    filters.push('tdc.classe_principal = ?');
    params.push(finalidade);
  }

  limite = Math.min(Math.max(1, Number(limite) || 50), LIMITE_MAX_DESPESAS);
  const offset = (Math.max(1, pagina) - 1) * limite;

  const executar = (filtersFinais, paramsFinais) => {
    const where = filtersFinais.length ? `WHERE ${filtersFinais.join(' AND ')}` : '';
    const total = db.prepare(`
      SELECT COUNT(*) AS n
      FROM transparencia_despesas td
      ${CLASSIFICACAO_JOIN}
      ${where}
    `).get(...paramsFinais).n;
    const dados = db.prepare(`
      SELECT
        td.id, td.exercicio_orcamento, td.empenho, td.tipo,
        td.data_empenho, td.data_liquidacao, td.data_pagamento,
        td.credor_nome, td.credor_cnpj, td.credor_chave, td.valor,
        td.funcao, td.unidade, td.programa, td.categoria_economica, td.fonte_recurso,
        td.historico, td.modalidade, td.licitacao_ref,
        td.documento_id,
        d.titulo AS documento_titulo, d.numero AS documento_numero,
        -- Mesmo critério de credorTemPerfil: credor só com OP não tem página.
        EXISTS (
          SELECT 1 FROM transparencia_despesas tp
          WHERE tp.credor_chave = td.credor_chave AND ${sqlSemOrdemPagamento('tp')}
        ) AS credor_tem_perfil,
        ${CLASSIFICACAO_SELECT}
      FROM transparencia_despesas td
      ${CLASSIFICACAO_JOIN}
      LEFT JOIN documentos d ON d.id = td.documento_id
      ${where}
      ORDER BY td.data_empenho DESC, td.id DESC
      LIMIT ? OFFSET ?
    `).all(...paramsFinais, limite, offset)
      .map((row) => ({ ...row, credor_tem_perfil: Boolean(row.credor_tem_perfil) }))
      .map(ocultarVinculoDocumentoInexato)
      .map(decorarDespesaComFinalidade);
    return { total, pagina: Number(pagina), limite, dados };
  };

  const ftsQuery = q ? sanitizeFtsQuery(q) : null;
  if (ftsQuery) {
    try {
      return executar(
        [...filters, 'td.id IN (SELECT rowid FROM despesas_fts WHERE despesas_fts MATCH ?)'],
        [...params, ftsQuery]
      );
    } catch {
      // Sintaxe FTS inválida — fallback LIKE em historico/credor
      const like = `%${String(q).slice(0, 100)}%`;
      return executar(
        [...filters, '(td.historico LIKE ? OR td.credor_nome LIKE ?)'],
        [...params, like, like]
      );
    }
  }

  return executar(filters, params);
}

function getDespesaPorEmpenho(exercicio, empenho) {
  return (
    db
      .prepare('SELECT * FROM transparencia_despesas WHERE exercicio_orcamento = ? AND empenho = ?')
      .get(Number(exercicio), String(empenho || '').trim()) || null
  );
}

module.exports = {
  upsertDespesa,
  getDespesaPorEmpenho,
  upsertReceita,
  crosswalkDespesasDocumentos,
  enriquecerDetalhesComEmpenhos,
  upsertColetaLog,
  getColetaLog,
  getDespesasPorDocumento,
  getResumoFinanceiroPorDocumento,
  getResumoAnual,
  getPainelResumo,
  getDespesas,
  getFilaPagamentos,
  getReceitasPorAno,
  getReceitasDetalheExercicio,
  backfillClassificacoesDespesas,
};
