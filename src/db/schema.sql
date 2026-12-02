CREATE TABLE IF NOT EXISTS documentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fonte TEXT NOT NULL,
  tipo TEXT NOT NULL,
  numero TEXT,
  ano INTEGER,
  titulo TEXT NOT NULL,
  resumo TEXT,
  data_publicacao TEXT,
  data_abertura TEXT,
  valor_estimado REAL,
  url_origem TEXT NOT NULL,
  url_pdf TEXT,
  texto_completo TEXT,
  dados_extras TEXT,
  hash_conteudo TEXT,
  status_coleta TEXT DEFAULT 'ok',
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS documentos_fontes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  fonte TEXT NOT NULL,
  url_origem TEXT NOT NULL,
  url_pdf TEXT NOT NULL DEFAULT '',
  hash_conteudo TEXT,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (documento_id, fonte, url_origem, url_pdf)
);

CREATE TABLE IF NOT EXISTS documentos_anexos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  nome TEXT,
  tipo TEXT,
  file_id TEXT,
  url TEXT NOT NULL,
  datahora TEXT,
  texto_completo TEXT,
  texto_hash TEXT,
  status_extracao TEXT DEFAULT 'pendente',
  erro TEXT,
  parser TEXT,
  paginas INTEGER,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (documento_id, url)
);

CREATE TABLE IF NOT EXISTS documentos_anexos_resumos_ai (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  anexo_id INTEGER NOT NULL REFERENCES documentos_anexos(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  modelo TEXT NOT NULL,
  contrato_versao TEXT NOT NULL,
  resumo_json TEXT NOT NULL,
  texto_hash TEXT NOT NULL,
  tokens_estimados INTEGER,
  confianca REAL,
  status TEXT DEFAULT 'ok',
  erro TEXT,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (anexo_id, texto_hash, contrato_versao)
);

-- Fila assíncrona de regeneração de resumo de anexo (mesmo padrão de
-- documentos_resumos_ai_jobs) — o botão "Regenerar" e a rotina em lote
-- enfileiram aqui; um worker em background processa um por vez.
CREATE TABLE IF NOT EXISTS documentos_anexos_resumos_ai_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  anexo_id INTEGER NOT NULL REFERENCES documentos_anexos(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  modelo TEXT NOT NULL,
  contrato_versao TEXT NOT NULL,
  texto_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente',
  force INTEGER NOT NULL DEFAULT 0,
  erro TEXT,
  resumo_ai_id INTEGER REFERENCES documentos_anexos_resumos_ai(id) ON DELETE SET NULL,
  tentativas INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  iniciado_em TEXT,
  finalizado_em TEXT,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Reextração completa dos itens do processo via IA (edital + atas
-- vinculadas) — substitui a extração heurística/regex quando disponível
-- com confiança suficiente. Mesmo padrão de documentos_anexos_resumos_ai:
-- resultado persistido por hash (não reprocessa se o texto não mudou).
CREATE TABLE IF NOT EXISTS documentos_itens_estruturados (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  modelo TEXT NOT NULL,
  contrato_versao TEXT NOT NULL,
  itens_json TEXT NOT NULL,
  texto_hash TEXT NOT NULL,
  confianca REAL,
  status TEXT DEFAULT 'ok',
  erro TEXT,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (documento_id, texto_hash, contrato_versao)
);

-- Fila assíncrona de estruturação de itens (mesmo padrão de
-- documentos_anexos_resumos_ai_jobs) — worker em background processa um
-- por vez, respeitando rate limit da NVIDIA.
CREATE TABLE IF NOT EXISTS documentos_itens_estruturacao_ai_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  modelo TEXT NOT NULL,
  contrato_versao TEXT NOT NULL,
  texto_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente',
  force INTEGER NOT NULL DEFAULT 0,
  erro TEXT,
  itens_estruturados_id INTEGER REFERENCES documentos_itens_estruturados(id) ON DELETE SET NULL,
  tentativas INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  iniciado_em TEXT,
  finalizado_em TEXT,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS inteligencia_fatos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  anexo_id INTEGER REFERENCES documentos_anexos(id) ON DELETE SET NULL,
  tipo TEXT NOT NULL,
  subtipo TEXT,
  descricao TEXT NOT NULL,
  quantidade REAL,
  unidade TEXT,
  valor REAL,
  data_evento TEXT,
  periodo_inicio TEXT,
  periodo_fim TEXT,
  local TEXT,
  ator TEXT,
  trecho_fonte TEXT,
  confianca REAL,
  origem TEXT NOT NULL,
  origem_hash TEXT NOT NULL UNIQUE,
  metadados_json TEXT,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS licitacoes_detalhes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  modalidade TEXT,
  status TEXT,
  vencedor_nome TEXT,
  vencedor_cnpj TEXT,
  valor_final REAL,
  numero_pncp TEXT,
  data_homologacao TEXT,
  origem TEXT,
  origem_detalhe TEXT,
  trecho_fonte TEXT,
  confianca REAL,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (documento_id)
);

CREATE TABLE IF NOT EXISTS licitacoes_produtos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  ano INTEGER,
  processo TEXT,
  modalidade TEXT,
  item_numero TEXT,
  lote_numero TEXT,
  descricao TEXT NOT NULL,
  descricao_normalizada TEXT,
  unidade TEXT,
  quantidade REAL,
  valor_unitario_estimado REAL,
  valor_total_estimado REAL,
  valor_unitario_final REAL,
  valor_total_final REAL,
  valor_final_tipo TEXT,
  valor_lote_final REAL,
  valor_global_final REAL,
  fornecedor_nome TEXT,
  fornecedor_cnpj TEXT,
  origem TEXT NOT NULL DEFAULT 'ia_resumo',
  origem_detalhe TEXT,
  trecho_fonte TEXT,
  resumo_ai_id INTEGER REFERENCES documentos_resumos_ai(id) ON DELETE SET NULL,
  confianca REAL,
  status_revisao TEXT NOT NULL DEFAULT 'pendente',
  grupo_id INTEGER REFERENCES produtos_grupos(id) ON DELETE SET NULL,
  hash_item TEXT NOT NULL,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (documento_id, hash_item)
);

CREATE TABLE IF NOT EXISTS licitacoes_produtos_validacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  produto_id INTEGER NOT NULL REFERENCES licitacoes_produtos(id) ON DELETE CASCADE,
  fonte TEXT NOT NULL,
  sistema_origem TEXT,
  valor_encontrado REAL,
  campo_validado TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente',
  divergencia_abs REAL,
  divergencia_pct REAL,
  payload_json TEXT,
  validado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS licitacoes_fontes_relacionadas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  fonte TEXT NOT NULL,
  sistema_origem TEXT,
  identificador TEXT NOT NULL,
  url TEXT,
  status_correspondencia TEXT NOT NULL DEFAULT 'sugerida',
  score REAL,
  payload_json TEXT,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (documento_id, fonte, identificador)
);

CREATE TABLE IF NOT EXISTS licitacoes_grupos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  processo_chave TEXT NOT NULL,
  ano INTEGER NOT NULL,
  processo_exibicao TEXT,
  titulo_resumo TEXT,
  documento_canonico_id INTEGER REFERENCES documentos(id) ON DELETE SET NULL,
  total_documentos INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (processo_chave, ano)
);

CREATE TABLE IF NOT EXISTS licitacoes_grupo_documentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grupo_id INTEGER NOT NULL REFERENCES licitacoes_grupos(id) ON DELETE CASCADE,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  papel TEXT NOT NULL DEFAULT 'publicacao',
  confianca REAL DEFAULT 1,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (grupo_id, documento_id)
);

CREATE TABLE IF NOT EXISTS coletas_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fonte TEXT NOT NULL,
  inicio TEXT NOT NULL,
  fim TEXT,
  status TEXT,
  itens_novos INTEGER DEFAULT 0,
  itens_atualizados INTEGER DEFAULT 0,
  itens_com_erro INTEGER DEFAULT 0,
  detalhes TEXT
);

CREATE TABLE IF NOT EXISTS documentos_resumos_ai (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  modelo TEXT NOT NULL,
  contrato_versao TEXT NOT NULL,
  resumo_json TEXT NOT NULL,
  texto_hash TEXT NOT NULL,
  tokens_estimados INTEGER,
  status TEXT DEFAULT 'ok',
  erro TEXT,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (documento_id, texto_hash, contrato_versao)
);

CREATE TABLE IF NOT EXISTS documentos_resumos_ai_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  modelo TEXT NOT NULL,
  contrato_versao TEXT NOT NULL,
  texto_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente',
  force INTEGER NOT NULL DEFAULT 0,
  erro TEXT,
  resumo_ai_id INTEGER REFERENCES documentos_resumos_ai(id) ON DELETE SET NULL,
  tentativas INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  iniciado_em TEXT,
  finalizado_em TEXT,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS fornecedores_perfil (
  cnpj TEXT PRIMARY KEY,
  nome_canonico TEXT,
  total_valor_produtos REAL NOT NULL DEFAULT 0,
  total_valor_vencedor REAL NOT NULL DEFAULT 0,
  total_valor_pago REAL NOT NULL DEFAULT 0,
  n_itens_produtos INTEGER NOT NULL DEFAULT 0,
  n_vitorias INTEGER NOT NULL DEFAULT 0,
  n_empenhos INTEGER NOT NULL DEFAULT 0,
  n_licitacoes_produtos INTEGER NOT NULL DEFAULT 0,
  n_licitacoes_vencedor INTEGER NOT NULL DEFAULT 0,
  n_anos_pago INTEGER NOT NULL DEFAULT 0,
  anos_ativos TEXT,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS credores_enriquecimentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  credor_chave TEXT NOT NULL,
  tipo_credor TEXT NOT NULL,
  fonte TEXT NOT NULL,
  identificador TEXT NOT NULL,
  dados_json TEXT NOT NULL,
  confianca REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  consultado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (credor_chave, fonte, identificador)
);

CREATE TABLE IF NOT EXISTS licitacoes_categorias (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  categoria TEXT NOT NULL,
  subcategoria TEXT,
  confianca REAL NOT NULL DEFAULT 0,
  origem TEXT NOT NULL DEFAULT 'keyword',
  keywords_matched TEXT,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (documento_id)
);

CREATE TABLE IF NOT EXISTS transparencia_despesas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER REFERENCES documentos(id) ON DELETE SET NULL,
  exercicio_orcamento INTEGER NOT NULL,
  empenho TEXT NOT NULL,
  tipo TEXT,
  data_empenho TEXT,
  data_liquidacao TEXT,
  data_pagamento TEXT,
  credor_nome TEXT,
  credor_cnpj TEXT,
  valor REAL NOT NULL DEFAULT 0,
  unidade TEXT,
  funcao TEXT,
  subfuncao TEXT,
  programa TEXT,
  projeto_atividade TEXT,
  categoria_economica TEXT,
  fonte_recurso TEXT,
  historico TEXT,
  licitacao_ref TEXT,
  modalidade TEXT,
  credor_cargo TEXT,
  co_tce TEXT,
  credor_chave TEXT,
  dados_extras TEXT,
  hash_despesa TEXT NOT NULL,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (exercicio_orcamento, empenho)
);
-- Índice de credor_chave é criado em transparencia-migracoes.js (após o
-- ALTER TABLE em bancos existentes — aqui quebraria em banco pré-migração).

-- Itens da nota fiscal de cada empenho (página de detalhe da despesa): base para comparar
-- preço unitário entre empenhos. Substituídos por inteiro a cada coleta do empenho.
CREATE TABLE IF NOT EXISTS transparencia_despesas_itens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  despesa_id INTEGER NOT NULL REFERENCES transparencia_despesas(id) ON DELETE CASCADE,
  nota_fiscal TEXT,
  item INTEGER NOT NULL,
  produto_codigo TEXT,
  produto TEXT,
  complemento TEXT,
  unidade TEXT,
  marca TEXT,
  quantidade REAL,
  valor_unitario REAL,
  valor_total REAL,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_transp_despesas_itens_despesa ON transparencia_despesas_itens(despesa_id);
CREATE INDEX IF NOT EXISTS idx_transp_despesas_itens_produto ON transparencia_despesas_itens(produto_codigo);

-- Movimentos do empenho (tabela SUBEMPENHOS da página de detalhe): o empenho original,
-- subempenhos com liquidação/pagamento (SE), anulações (AN) etc. Única fonte de pagamento dos
-- empenhos estimativos/globais. Substituídos por inteiro a cada leitura do detalhe.
CREATE TABLE IF NOT EXISTS transparencia_despesas_movimentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  despesa_id INTEGER NOT NULL REFERENCES transparencia_despesas(id) ON DELETE CASCADE,
  ordem INTEGER NOT NULL,
  subempenho TEXT,
  tipo TEXT,
  data_empenho TEXT,
  valor_empenhado REAL,
  data_liquidacao TEXT,
  valor_liquidado REAL,
  data_pagamento TEXT,
  valor_pago REAL
);
CREATE INDEX IF NOT EXISTS idx_transp_despesas_movimentos_despesa ON transparencia_despesas_movimentos(despesa_id);

-- Totais oficiais ("Total Orçamentária") do detalhe. Não são a soma das linhas: no portal, a
-- anulação de um valor já pago entra no total pago, mas não na coluna da linha.
CREATE TABLE IF NOT EXISTS transparencia_despesas_execucao (
  despesa_id INTEGER PRIMARY KEY REFERENCES transparencia_despesas(id) ON DELETE CASCADE,
  valor_empenhado REAL,
  valor_liquidado REAL,
  valor_pago REAL,
  ultima_liquidacao TEXT,
  ultimo_pagamento TEXT,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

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

CREATE TABLE IF NOT EXISTS transparencia_receitas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  exercicio INTEGER NOT NULL,
  codigo_receita TEXT NOT NULL,
  nome_receita TEXT,
  tipo_conta TEXT,
  valor_previsto REAL NOT NULL DEFAULT 0,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (exercicio, codigo_receita)
);

-- Folha salarial (contracheque) -- mesmo portal/fluxo de despesas, mas
-- entidade distinta: chave por CPF/vinculo (pessoa), nao por empenho, e
-- recorrente por competencia (mes) em vez de por evento de pagamento.
CREATE TABLE IF NOT EXISTS transparencia_folha (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vinculo TEXT NOT NULL,
  matricula TEXT NOT NULL,
  competencia_ano INTEGER NOT NULL,
  competencia_mes INTEGER NOT NULL,
  nome_servidor TEXT,
  cpf_mascarado TEXT,
  situacao TEXT,
  forma_admissao TEXT,
  cargo TEXT,
  funcao TEXT,
  secretaria TEXT,
  lotacao TEXT,
  sigla_cargo TEXT,
  data_admissao TEXT,
  carga_horaria TEXT,
  salario_base REAL NOT NULL DEFAULT 0,
  remuneracao_bruta REAL NOT NULL DEFAULT 0,
  total_liquido REAL NOT NULL DEFAULT 0,
  dados_extras TEXT,
  hash_folha TEXT NOT NULL,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (vinculo, matricula, competencia_ano, competencia_mes)
);

CREATE INDEX IF NOT EXISTS idx_transp_folha_competencia ON transparencia_folha(competencia_ano, competencia_mes);
CREATE INDEX IF NOT EXISTS idx_transp_folha_secretaria ON transparencia_folha(secretaria);
CREATE INDEX IF NOT EXISTS idx_transp_folha_cargo ON transparencia_folha(cargo);
CREATE INDEX IF NOT EXISTS idx_transp_folha_vinculo_matricula ON transparencia_folha(vinculo, matricula);

CREATE TABLE IF NOT EXISTS produtos_grupos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rotulo_canonico TEXT NOT NULL,
  n_itens INTEGER NOT NULL DEFAULT 0,
  n_variacoes INTEGER NOT NULL DEFAULT 0,
  metodo TEXT NOT NULL DEFAULT 'embeddings',
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS transparencia_coletas_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fonte TEXT NOT NULL DEFAULT 'portal_transparencia',
  tipo TEXT NOT NULL,
  exercicio INTEGER NOT NULL,
  mes INTEGER,
  registros INTEGER NOT NULL DEFAULT 0,
  novos INTEGER NOT NULL DEFAULT 0,
  atualizados INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  erro TEXT,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (tipo, exercicio, mes)
);

CREATE INDEX IF NOT EXISTS idx_documentos_fonte ON documentos(fonte);
CREATE INDEX IF NOT EXISTS idx_documentos_tipo ON documentos(tipo);
CREATE INDEX IF NOT EXISTS idx_documentos_data_publicacao ON documentos(data_publicacao);
CREATE INDEX IF NOT EXISTS idx_documentos_url_pdf ON documentos(url_pdf);
CREATE INDEX IF NOT EXISTS idx_documentos_numero_ano ON documentos(numero, ano);
CREATE INDEX IF NOT EXISTS idx_documentos_anexos_documento_id ON documentos_anexos(documento_id);
CREATE INDEX IF NOT EXISTS idx_documentos_anexos_tipo ON documentos_anexos(tipo);
CREATE INDEX IF NOT EXISTS idx_documentos_anexos_status ON documentos_anexos(status_extracao);
CREATE INDEX IF NOT EXISTS idx_anexos_resumos_anexo ON documentos_anexos_resumos_ai(anexo_id);
CREATE INDEX IF NOT EXISTS idx_anexos_resumos_status ON documentos_anexos_resumos_ai(status);
CREATE INDEX IF NOT EXISTS idx_anexos_resumos_ai_jobs_anexo_hash
  ON documentos_anexos_resumos_ai_jobs(anexo_id, texto_hash, contrato_versao, status);
CREATE INDEX IF NOT EXISTS idx_anexos_resumos_ai_jobs_status
  ON documentos_anexos_resumos_ai_jobs(status, atualizado_em);
CREATE INDEX IF NOT EXISTS idx_inteligencia_fatos_doc ON inteligencia_fatos(documento_id);
CREATE INDEX IF NOT EXISTS idx_inteligencia_fatos_anexo ON inteligencia_fatos(anexo_id);
CREATE INDEX IF NOT EXISTS idx_inteligencia_fatos_tipo ON inteligencia_fatos(tipo, subtipo);
CREATE INDEX IF NOT EXISTS idx_inteligencia_fatos_periodo ON inteligencia_fatos(periodo_inicio, periodo_fim, data_evento);
CREATE INDEX IF NOT EXISTS idx_licitacoes_detalhes_origem ON licitacoes_detalhes(origem);
CREATE INDEX IF NOT EXISTS idx_licitacoes_detalhes_numero_pncp ON licitacoes_detalhes(numero_pncp);
-- Um processo do PNCP tem um só documento canônico com valor/vencedor (src/db/pncp-resultados-repo.js).
-- Documento que chega ou ganha o mesmo numero_pncp depois da sincronização entra neutralizado,
-- seja qual for o escritor (texto, coleta, IA, scripts); senão o ano soma o processo duas vezes.
CREATE TRIGGER IF NOT EXISTS licitacoes_detalhes_pncp_nao_canonico_ai AFTER INSERT ON licitacoes_detalhes
WHEN NEW.numero_pncp IS NOT NULL
  AND IFNULL(NEW.origem_detalhe, '') NOT LIKE 'pncp_resultados%'
  AND EXISTS (SELECT 1 FROM licitacoes_detalhes c
              WHERE c.numero_pncp = NEW.numero_pncp AND c.origem_detalhe = 'pncp_resultados'
                AND c.documento_id <> NEW.documento_id)
BEGIN
  UPDATE licitacoes_detalhes
  SET valor_final = NULL, vencedor_nome = NULL, vencedor_cnpj = NULL, data_homologacao = NULL,
      origem = 'pncp_orgaos', origem_detalhe = 'pncp_resultados_nao_canonico',
      trecho_fonte = NULL, confianca = NULL
  WHERE documento_id = NEW.documento_id;
END;
CREATE TRIGGER IF NOT EXISTS licitacoes_detalhes_pncp_nao_canonico_au
AFTER UPDATE OF numero_pncp, valor_final, vencedor_nome, vencedor_cnpj, data_homologacao, origem_detalhe
ON licitacoes_detalhes
WHEN NEW.numero_pncp IS NOT NULL
  AND IFNULL(NEW.origem_detalhe, '') NOT LIKE 'pncp_resultados%'
  AND EXISTS (SELECT 1 FROM licitacoes_detalhes c
              WHERE c.numero_pncp = NEW.numero_pncp AND c.origem_detalhe = 'pncp_resultados'
                AND c.documento_id <> NEW.documento_id)
BEGIN
  UPDATE licitacoes_detalhes
  SET valor_final = NULL, vencedor_nome = NULL, vencedor_cnpj = NULL, data_homologacao = NULL,
      origem = 'pncp_orgaos', origem_detalhe = 'pncp_resultados_nao_canonico',
      trecho_fonte = NULL, confianca = NULL
  WHERE documento_id = NEW.documento_id;
END;
CREATE INDEX IF NOT EXISTS idx_licitacoes_produtos_documento_id ON licitacoes_produtos(documento_id);
CREATE INDEX IF NOT EXISTS idx_licitacoes_produtos_ano ON licitacoes_produtos(ano);
CREATE INDEX IF NOT EXISTS idx_licitacoes_produtos_descricao_normalizada ON licitacoes_produtos(descricao_normalizada);
CREATE INDEX IF NOT EXISTS idx_licitacoes_produtos_origem ON licitacoes_produtos(origem);
CREATE INDEX IF NOT EXISTS idx_licitacoes_produtos_status_revisao ON licitacoes_produtos(status_revisao);
CREATE INDEX IF NOT EXISTS idx_licitacoes_produtos_validacoes_produto_id ON licitacoes_produtos_validacoes(produto_id);
CREATE INDEX IF NOT EXISTS idx_licitacoes_produtos_validacoes_status ON licitacoes_produtos_validacoes(status);
CREATE INDEX IF NOT EXISTS idx_licitacoes_fontes_relacionadas_documento_id ON licitacoes_fontes_relacionadas(documento_id);
CREATE INDEX IF NOT EXISTS idx_licitacoes_fontes_relacionadas_fonte ON licitacoes_fontes_relacionadas(fonte);
CREATE INDEX IF NOT EXISTS idx_licitacoes_fontes_relacionadas_status ON licitacoes_fontes_relacionadas(status_correspondencia);
CREATE INDEX IF NOT EXISTS idx_licitacoes_grupos_ano ON licitacoes_grupos(ano);
CREATE INDEX IF NOT EXISTS idx_licitacoes_grupos_processo ON licitacoes_grupos(processo_chave);
CREATE INDEX IF NOT EXISTS idx_licitacoes_grupo_documentos_grupo_id ON licitacoes_grupo_documentos(grupo_id);
CREATE INDEX IF NOT EXISTS idx_licitacoes_grupo_documentos_documento_id ON licitacoes_grupo_documentos(documento_id);
CREATE INDEX IF NOT EXISTS idx_resumos_ai_documento_id ON documentos_resumos_ai(documento_id);
CREATE INDEX IF NOT EXISTS idx_resumos_ai_texto_hash ON documentos_resumos_ai(texto_hash);
CREATE INDEX IF NOT EXISTS idx_resumos_ai_status_recente
  ON documentos_resumos_ai(status, atualizado_em DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_resumos_ai_jobs_documento_hash
  ON documentos_resumos_ai_jobs(documento_id, texto_hash, contrato_versao, status);
CREATE INDEX IF NOT EXISTS idx_resumos_ai_jobs_status
  ON documentos_resumos_ai_jobs(status, atualizado_em);
CREATE INDEX IF NOT EXISTS idx_credores_enriq_chave ON credores_enriquecimentos(credor_chave);
CREATE INDEX IF NOT EXISTS idx_credores_enriq_fonte ON credores_enriquecimentos(fonte);
CREATE INDEX IF NOT EXISTS idx_licitacoes_categorias_documento ON licitacoes_categorias(documento_id);
CREATE INDEX IF NOT EXISTS idx_licitacoes_categorias_categoria ON licitacoes_categorias(categoria);
CREATE INDEX IF NOT EXISTS idx_transp_despesas_exercicio ON transparencia_despesas(exercicio_orcamento);
CREATE INDEX IF NOT EXISTS idx_transp_despesas_empenho ON transparencia_despesas(empenho);
CREATE INDEX IF NOT EXISTS idx_transp_despesas_credor_cnpj ON transparencia_despesas(credor_cnpj);
CREATE INDEX IF NOT EXISTS idx_transp_despesas_data_empenho ON transparencia_despesas(data_empenho);
CREATE INDEX IF NOT EXISTS idx_transp_despesas_licitacao_ref ON transparencia_despesas(licitacao_ref);
CREATE INDEX IF NOT EXISTS idx_transp_despesas_documento_id ON transparencia_despesas(documento_id);
CREATE INDEX IF NOT EXISTS idx_transp_classif_classe ON transparencia_despesas_classificacoes(classe_principal);
CREATE INDEX IF NOT EXISTS idx_transp_classif_versao ON transparencia_despesas_classificacoes(versao);
CREATE INDEX IF NOT EXISTS idx_transp_receitas_exercicio ON transparencia_receitas(exercicio);
CREATE INDEX IF NOT EXISTS idx_licitacoes_produtos_grupo_id ON licitacoes_produtos(grupo_id);

CREATE TABLE IF NOT EXISTS admin_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ativo',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    last_login_at TEXT,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT
);

CREATE TABLE IF NOT EXISTS admin_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    user_agent TEXT,
    ip TEXT,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_token_hash ON admin_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_user_id ON admin_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires_at ON admin_sessions(expires_at);


-- FTS5 — Busca textual nos documentos
-- Tabela de conteúdo (content table) — FTS sincroniza com documentos via triggers
CREATE VIRTUAL TABLE IF NOT EXISTS documentos_fts USING fts5(
  titulo,
  resumo,
  texto_completo,
  content='documentos',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);

-- Triggers para manter o índice FTS atualizado automaticamente
CREATE TRIGGER IF NOT EXISTS documentos_fts_ai AFTER INSERT ON documentos BEGIN
  INSERT INTO documentos_fts(rowid, titulo, resumo, texto_completo)
  VALUES (new.id, new.titulo, new.resumo, new.texto_completo);
END;

CREATE TRIGGER IF NOT EXISTS documentos_fts_ad AFTER DELETE ON documentos BEGIN
  INSERT INTO documentos_fts(documentos_fts, rowid, titulo, resumo, texto_completo)
  VALUES ('delete', old.id, old.titulo, old.resumo, old.texto_completo);
END;

CREATE TRIGGER IF NOT EXISTS documentos_fts_au AFTER UPDATE ON documentos BEGIN
  INSERT INTO documentos_fts(documentos_fts, rowid, titulo, resumo, texto_completo)
  VALUES ('delete', old.id, old.titulo, old.resumo, old.texto_completo);
  INSERT INTO documentos_fts(rowid, titulo, resumo, texto_completo)
  VALUES (new.id, new.titulo, new.resumo, new.texto_completo);
END;

-- FTS5 — Busca textual nos empenhos (histórico + credor)
CREATE VIRTUAL TABLE IF NOT EXISTS despesas_fts USING fts5(
  historico,
  credor_nome,
  empenho,
  content='transparencia_despesas',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS despesas_fts_ai AFTER INSERT ON transparencia_despesas BEGIN
  INSERT INTO despesas_fts(rowid, historico, credor_nome, empenho)
  VALUES (new.id, new.historico, new.credor_nome, new.empenho);
END;

CREATE TRIGGER IF NOT EXISTS despesas_fts_ad AFTER DELETE ON transparencia_despesas BEGIN
  INSERT INTO despesas_fts(despesas_fts, rowid, historico, credor_nome, empenho)
  VALUES ('delete', old.id, old.historico, old.credor_nome, old.empenho);
END;

CREATE TRIGGER IF NOT EXISTS despesas_fts_au AFTER UPDATE OF historico, credor_nome, empenho ON transparencia_despesas
WHEN old.historico IS NOT new.historico OR old.credor_nome IS NOT new.credor_nome OR old.empenho IS NOT new.empenho BEGIN
  INSERT INTO despesas_fts(despesas_fts, rowid, historico, credor_nome, empenho)
  VALUES ('delete', old.id, old.historico, old.credor_nome, old.empenho);
  INSERT INTO despesas_fts(rowid, historico, credor_nome, empenho)
  VALUES (new.id, new.historico, new.credor_nome, new.empenho);
END;

-- FTS5 — Busca textual na folha salarial (nome, cargo, secretaria)
CREATE VIRTUAL TABLE IF NOT EXISTS folha_fts USING fts5(
  nome_servidor,
  cargo,
  secretaria,
  content='transparencia_folha',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS folha_fts_ai AFTER INSERT ON transparencia_folha BEGIN
  INSERT INTO folha_fts(rowid, nome_servidor, cargo, secretaria)
  VALUES (new.id, new.nome_servidor, new.cargo, new.secretaria);
END;

CREATE TRIGGER IF NOT EXISTS folha_fts_ad AFTER DELETE ON transparencia_folha BEGIN
  INSERT INTO folha_fts(folha_fts, rowid, nome_servidor, cargo, secretaria)
  VALUES ('delete', old.id, old.nome_servidor, old.cargo, old.secretaria);
END;

CREATE TRIGGER IF NOT EXISTS folha_fts_au AFTER UPDATE ON transparencia_folha BEGIN
  INSERT INTO folha_fts(folha_fts, rowid, nome_servidor, cargo, secretaria)
  VALUES ('delete', old.id, old.nome_servidor, old.cargo, old.secretaria);
  INSERT INTO folha_fts(rowid, nome_servidor, cargo, secretaria)
  VALUES (new.id, new.nome_servidor, new.cargo, new.secretaria);
END;

-- Tabela de detalhes estruturados de emendas parlamentares
-- Referencia documentos WHERE tipo = 'emenda_parlamentar'
-- Campos extraidos pelo parser src/parsers/emenda-parlamentar.js
CREATE TABLE IF NOT EXISTS emendas_detalhes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  esfera TEXT,                    -- 'estadual' | 'federal'
  numero_emenda TEXT,
  nome_parlamentar TEXT,
  cargo_parlamentar TEXT,
  partido TEXT,
  tipo_emenda TEXT,               -- 'Individual' | 'Bancada'
  tipo_transferencia TEXT,
  objeto TEXT,
  objeto_detalhado TEXT,
  valor_repasse REAL,
  valor_repasse_raw TEXT,
  valor_contrapartida REAL,
  orgao_transferidor TEXT,
  instrumento_legal TEXT,
  categoria_economica TEXT,
  unidade_executora TEXT,
  gestor_responsavel TEXT,
  data_inicio TEXT,               -- ISO YYYY-MM-DD
  data_termino TEXT,
  data_recebimento TEXT,
  dados_despesa TEXT,
  ano_referencia INTEGER,          -- recebimento > número da emenda > início (não o ano da postagem)
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (documento_id)
);

CREATE INDEX IF NOT EXISTS idx_emendas_detalhes_esfera ON emendas_detalhes(esfera);
CREATE INDEX IF NOT EXISTS idx_emendas_detalhes_parlamentar ON emendas_detalhes(nome_parlamentar);
CREATE INDEX IF NOT EXISTS idx_emendas_detalhes_partido ON emendas_detalhes(partido);

-- ── Alertas de Inteligência (insights recorrentes sobre os resumos IA) ──────────
CREATE TABLE IF NOT EXISTS alertas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo TEXT NOT NULL,                          -- 'tematico' | 'processo'
  categoria TEXT,
  subcategoria TEXT,
  severidade TEXT NOT NULL DEFAULT 'info',     -- 'info' | 'atencao' | 'critico'
  titulo TEXT NOT NULL,
  narrativa TEXT,
  metadados_json TEXT,
  periodo_inicio TEXT,
  periodo_fim TEXT,
  valor_total REAL,
  valor_periodo_label TEXT,
  documentos_ids_json TEXT,
  questionamentos_json TEXT,
  confianca REAL,
  status TEXT NOT NULL DEFAULT 'ativo',         -- 'ativo' | 'arquivado' | 'suprimido'
  estado_editorial TEXT NOT NULL DEFAULT 'candidato', -- candidato | evidencias_prontas | analisado | revisao | publicado | rejeitado
  evidencias_hash TEXT,
  qualidade_motivos_json TEXT NOT NULL DEFAULT '[]',
  qualidade_versao TEXT,
  publicado_em TEXT,
  chave_unica TEXT NOT NULL UNIQUE,
  ultima_publicacao_documento TEXT,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_alertas_status_pub ON alertas(status, estado_editorial, ultima_publicacao_documento DESC);
CREATE INDEX IF NOT EXISTS idx_alertas_categoria ON alertas(categoria, severidade);

CREATE TABLE IF NOT EXISTS alertas_editorial_historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  alerta_id INTEGER NOT NULL REFERENCES alertas(id) ON DELETE CASCADE,
  estado_anterior TEXT,
  estado_novo TEXT NOT NULL,
  origem TEXT NOT NULL,
  motivos_json TEXT NOT NULL DEFAULT '[]',
  evidencias_hash TEXT,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_alertas_editorial_historico_alerta
  ON alertas_editorial_historico(alerta_id, criado_em DESC);

CREATE TABLE IF NOT EXISTS alertas_documentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  alerta_id INTEGER NOT NULL REFERENCES alertas(id) ON DELETE CASCADE,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  papel TEXT NOT NULL DEFAULT 'relacionado',
  trecho_fonte TEXT,
  UNIQUE (alerta_id, documento_id)
);

CREATE INDEX IF NOT EXISTS idx_alertas_documentos_doc ON alertas_documentos(documento_id);

CREATE TABLE IF NOT EXISTS alertas_evidencias (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  alerta_id INTEGER NOT NULL REFERENCES alertas(id) ON DELETE CASCADE,
  documento_id INTEGER REFERENCES documentos(id) ON DELETE CASCADE,
  anexo_id INTEGER REFERENCES documentos_anexos(id) ON DELETE SET NULL,
  fato_id INTEGER REFERENCES inteligencia_fatos(id) ON DELETE SET NULL,
  papel TEXT NOT NULL DEFAULT 'evidencia',
  trecho_fonte TEXT,
  metadados_json TEXT,
  evidencia_hash TEXT NOT NULL,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (alerta_id, evidencia_hash)
);

CREATE INDEX IF NOT EXISTS idx_alertas_evidencias_alerta ON alertas_evidencias(alerta_id);
CREATE INDEX IF NOT EXISTS idx_alertas_evidencias_fato ON alertas_evidencias(fato_id);
CREATE INDEX IF NOT EXISTS idx_alertas_evidencias_anexo ON alertas_evidencias(anexo_id);

CREATE TABLE IF NOT EXISTS alertas_watermark (
  chave TEXT PRIMARY KEY,
  ultimo_processado_em TEXT,
  total_gerados INTEGER DEFAULT 0,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS alertas_config (
  chave TEXT PRIMARY KEY,
  valor_json TEXT NOT NULL,
  descricao TEXT,
  editavel INTEGER NOT NULL DEFAULT 1,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

-- ── Câmara Municipal: projetos de lei em tramitação, vereadores e votos ─────
-- Domínio novo (não é "documento publicado" como legislacao/fonte=camara em
-- `documentos` -- é processo/pessoa em andamento). Chaves = id nativo da
-- fonte (INT_PES/INT_PRJT) pra facilitar re-sync sem mapear id proprio.
CREATE TABLE IF NOT EXISTS camara_vereadores (
  int_pes INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Vereadores eleitos e suplentes segundo o TSE (dados abertos, resultados-<ano>). Completa o
-- cadastro do SGC, que não lista todos; o casamento com o SGC é pelo nome (src/camara/parlamentares.js).
-- Só dados públicos da candidatura: nada de CPF, e-mail ou título de eleitor.
CREATE TABLE IF NOT EXISTS camara_candidaturas_tse (
  sq_candidato TEXT PRIMARY KEY,
  ano_eleicao INTEGER NOT NULL,
  numero TEXT,
  nome TEXT NOT NULL,
  nome_urna TEXT,
  partido TEXT,
  votos INTEGER NOT NULL DEFAULT 0,
  situacao TEXT NOT NULL,
  url_origem TEXT NOT NULL,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Um vereador pode ter varios mandatos (legislaturas diferentes, ou trocou de partido)
CREATE TABLE IF NOT EXISTS camara_mandatos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  int_pes INTEGER NOT NULL REFERENCES camara_vereadores(int_pes) ON DELETE CASCADE,
  periodo_inicio INTEGER NOT NULL,
  periodo_fim INTEGER NOT NULL,
  partido TEXT,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (int_pes, periodo_inicio)
);

CREATE TABLE IF NOT EXISTS camara_projetos (
  int_prjt INTEGER PRIMARY KEY,
  c_org TEXT NOT NULL DEFAULT 'P',
  tipo TEXT,
  numero TEXT,
  exercicio INTEGER,
  autor_texto TEXT,
  origem TEXT,
  ementa TEXT,
  situacao TEXT,
  localizacao TEXT,
  anexo_url TEXT,
  anexo_nome TEXT,
  hash_projeto TEXT NOT NULL,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_camara_projetos_exercicio ON camara_projetos(exercicio);
CREATE INDEX IF NOT EXISTS idx_camara_projetos_situacao ON camara_projetos(situacao);

-- Pronta pra usar quando/se a fonte tiver dado de votacao real -- confirmado
-- ao vivo em 09/09/2026: os 108 projetos existentes nunca saíram de
-- "Rascunho", buscarDadosVotacao.php nunca tem payload populado. Fica vazia.
CREATE TABLE IF NOT EXISTS camara_votos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  int_sess INTEGER NOT NULL,
  int_prjt INTEGER NOT NULL REFERENCES camara_projetos(int_prjt) ON DELETE CASCADE,
  int_turno INTEGER NOT NULL,
  int_pes INTEGER NOT NULL REFERENCES camara_vereadores(int_pes) ON DELETE CASCADE,
  voto TEXT,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (int_sess, int_prjt, int_turno, int_pes)
);

CREATE TABLE IF NOT EXISTS camara_coletas_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo TEXT NOT NULL,
  exercicio INTEGER,
  registros INTEGER NOT NULL DEFAULT 0,
  novos INTEGER NOT NULL DEFAULT 0,
  atualizados INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  erro TEXT,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (tipo, exercicio)
);

-- Videos das sessoes no canal da Camara (YouTube). O feed do canal diz o que existe; a
-- transcricao vem depois, da legenda automatica, baixada de fora da VM (o YouTube exige
-- login para IP de datacenter -- conferido em 13/11/2026).
CREATE TABLE IF NOT EXISTS camara_videos (
  video_id TEXT PRIMARY KEY,
  titulo TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'outro',
  numero INTEGER,
  publicado_em TEXT NOT NULL,
  status_transcricao TEXT NOT NULL DEFAULT 'pendente',
  origem_transcricao TEXT,
  transcrito_em TEXT,
  coletado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_camara_videos_publicado_em ON camara_videos(publicado_em);

-- Transcricao em blocos de ~1 minuto: inicio_seg permite mandar o leitor ao instante do video.
CREATE TABLE IF NOT EXISTS camara_video_trechos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  video_id TEXT NOT NULL REFERENCES camara_videos(video_id) ON DELETE CASCADE,
  inicio_seg INTEGER NOT NULL,
  texto TEXT NOT NULL,
  UNIQUE (video_id, inicio_seg)
);

-- Sessoes da Camara extraidas das atas por IA (presenca e votacoes) e conferidas contra o
-- texto. texto_hash + versao_extrator dizem quando reextrair; status_validacao e avisos_json
-- guardam o resultado da ultima conferencia (ver src/camara/sessao-ata.js).
CREATE TABLE IF NOT EXISTS camara_sessoes (
  documento_id INTEGER PRIMARY KEY REFERENCES documentos(id) ON DELETE CASCADE,
  data_sessao TEXT,
  presidente TEXT,
  texto_hash TEXT NOT NULL,
  versao_extrator TEXT NOT NULL,
  modelo TEXT,
  status_validacao TEXT NOT NULL,
  avisos_json TEXT NOT NULL DEFAULT '[]',
  extraido_em TEXT DEFAULT CURRENT_TIMESTAMP,
  validado_em TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_camara_sessoes_data_sessao ON camara_sessoes(data_sessao);

CREATE TABLE IF NOT EXISTS camara_sessao_presencas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES camara_sessoes(documento_id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  situacao TEXT NOT NULL,
  UNIQUE (documento_id, nome)
);

CREATE TABLE IF NOT EXISTS camara_sessao_votacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES camara_sessoes(documento_id) ON DELETE CASCADE,
  ordem INTEGER NOT NULL,
  materia TEXT NOT NULL,
  descricao TEXT,
  resultado TEXT NOT NULL,
  votos_favoraveis INTEGER,
  votos_contrarios INTEGER,
  abstencoes INTEGER,
  trecho TEXT NOT NULL,
  UNIQUE (documento_id, ordem)
);

CREATE TABLE IF NOT EXISTS camara_sessao_votos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  votacao_id INTEGER NOT NULL REFERENCES camara_sessao_votacoes(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  voto TEXT NOT NULL,
  UNIQUE (votacao_id, nome)
);
