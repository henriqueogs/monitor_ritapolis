const path = require('path');
const dotenv = require('dotenv');
const { lerMunicipio, SLUG_PADRAO } = require('./municipio');

dotenv.config();

const municipio = lerMunicipio({ slug: process.env.MUNICIPIO || SLUG_PADRAO });

const rootDir = process.cwd();

function resolveFromRoot(value, fallback) {
  return path.resolve(rootDir, value || fallback);
}

// Número de env: valor ausente ou inválido (NaN) cai no padrão, nunca vira NaN silencioso
// (um teto comparado com NaN deixaria de limitar).
function numeroOuPadrao(value, fallback) {
  const numero = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(numero) ? numero : fallback;
}

module.exports = {
  rootDir,
  dbPath: resolveFromRoot(process.env.DB_PATH, './data/ritapolis.db'),
  logDir: resolveFromRoot(process.env.LOG_DIR, './logs'),
  apiPort: Number(process.env.PORT || process.env.API_PORT || 3001),
  apiHost: process.env.API_HOST || '0.0.0.0',
  // Teto do trabalho de IA em documentos históricos (força-tarefa temporária).
  pipelineHistoricalDocsPerDay: Number(process.env.PIPELINE_HISTORICAL_DOCS_PER_DAY || 10),
  pipelineHistoricalBudgetMs: Number(process.env.PIPELINE_HISTORICAL_BUDGET_MS || 3000000),
  // vazio = 25% do orcamento (ver FAIL_BUDGET_SHARE em pipeline/queue.js)
  pipelineHistoricalFailBudgetMs: process.env.PIPELINE_HISTORICAL_FAIL_BUDGET_MS
    ? Number(process.env.PIPELINE_HISTORICAL_FAIL_BUDGET_MS)
    : undefined,
  // Primeiro exercício considerado na análise financeira (antes disso faltam dados de função).
  inteligenciaAnoMin: Number(process.env.INTELIGENCIA_ANO_MIN || 2023),
  // vazio = 25% do orcamento (ver ITEMS_BUDGET_SHARE em pipeline/queue.js)
  pipelineHistoricalItemsBudgetMs: process.env.PIPELINE_HISTORICAL_ITEMS_BUDGET_MS
    ? Number(process.env.PIPELINE_HISTORICAL_ITEMS_BUDGET_MS)
    : undefined,
  // vazio = 30 min por documento (ver ITEMS_JOB_CAP_MS em pipeline/queue.js)
  pipelineHistoricalItemsJobCapMs: process.env.PIPELINE_HISTORICAL_ITEMS_JOB_CAP_MS
    ? Number(process.env.PIPELINE_HISTORICAL_ITEMS_JOB_CAP_MS)
    : undefined,
  frontendApiUrl: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api',
  collectorDelayMs: Number(process.env.COLETOR_DELAY_MS || 1000),
  collectorTimeoutMs: Number(process.env.COLETOR_TIMEOUT_MS || 15000),
  collectorRetryMax: Number(process.env.COLETOR_RETRY_MAX || 3),
  collectorMaxResponseBytes: Number(process.env.COLETOR_MAX_RESPONSE_BYTES || 50 * 1024 * 1024),
  collectorMaxRedirects: Number(process.env.COLETOR_MAX_REDIRECTS || 5),
  prefeituraSyncCheckIntervalMs: Number(process.env.PREFEITURA_SYNC_CHECK_INTERVAL_MS || 10 * 60 * 1000),
  // VM de 1 GB -- default 64 MB de cache de pagina; reduzir via env se a
  // memoria apertar (ver workflow vm-capacity-check).
  sqliteCacheKb: Number(process.env.SQLITE_CACHE_KB || 65536),
  sqliteMmapBytes: Number(process.env.SQLITE_MMAP_BYTES || 268435456),
  collectorUserAgent:
    process.env.COLETOR_USER_AGENT ||
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  // Identidade do município: padrão vem de municipios/<MUNICIPIO>/municipio.json (ADR 0007); cada
  // variável individual ainda vence o arquivo. Acesso no código de produção: src/ente.js (valida).
  municipio: municipio.slug,
  municipioNome: process.env.MUNICIPIO_NOME || municipio.nome,
  ufMunicipio: process.env.UF_MUNICIPIO || municipio.uf,
  ibgeCode: process.env.IBGE_CODE || municipio.ibge,
  // Código do município no TSE (SG_UE), diferente do IBGE; opcional.
  tseCodigoMunicipio: process.env.TSE_CODIGO_MUNICIPIO || municipio.codigoTse || null,
  cnpjPrefeitura: process.env.CNPJ_PREFEITURA || municipio.cnpjPrefeitura,
  cnpjCamara: process.env.CNPJ_CAMARA || municipio.cnpjCamara,
  // Endereços das fontes oficiais e do site público; acesso no código de produção: src/fontes.js.
  dominioSite: municipio.dominioSite,
  dominioPrefeitura: municipio.dominioPrefeitura,
  dominioCamara: municipio.dominioCamara,
  portalTransparencia: municipio.portalTransparencia,
  youtubeCanalCamara: municipio.youtubeCanalCamara || null,
  youtubePlayerUrl:
    process.env.YOUTUBE_PLAYER_URL || 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
  pncpBaseUrl: process.env.PNCP_BASE_URL || 'https://pncp.gov.br/api/consulta',
  // API pública de leitura por órgão/compra (itens e resultados homologados).
  pncpApiUrl: process.env.PNCP_API_URL || 'https://pncp.gov.br/api/pncp',
  pncpOrgaosUrl: process.env.PNCP_ORGAOS_URL || 'https://pncp.gov.br/pncp-api/v1',
  receitaCnpjBaseUrl: process.env.RECEITA_CNPJ_BASE_URL || 'https://brasilapi.com.br/api/cnpj/v1',
  credorEnriquecimentoIntervalDias: Number(process.env.CREDOR_ENRIQUECIMENTO_INTERVAL_DIAS || 90),
  credorEnriquecimentoSleepMs: Number(process.env.CREDOR_ENRIQUECIMENTO_SLEEP_MS || 350),
  aiSummaryEnabled: String(process.env.AI_SUMMARY_ENABLED || 'true').toLowerCase() !== 'false',
  aiProvider: process.env.AI_PROVIDER || 'nvidia',
  aiContractVersion: process.env.AI_CONTRACT_VERSION || '1.1',
  aiMaxCharsDirect: Number(process.env.AI_MAX_CHARS_DIRECT || 80000),
  aiChunkSizeChars: Number(process.env.AI_CHUNK_SIZE_CHARS || 6000),
  aiMinChunkSizeChars: Number(process.env.AI_MIN_CHUNK_SIZE_CHARS || 3000),
  aiChunkOverlapChars: Number(process.env.AI_CHUNK_OVERLAP_CHARS || 600),
  aiMaxChunksPerDocument: Number(process.env.AI_MAX_CHUNKS_PER_DOCUMENT || 40),
  // 180s desde 22/10/2026: com nemotron-3-ultra (ver nvidiaModel) a campanha teve 17 timeouts em
  // 5,5h com 120s, contra 1 erro 429. Cabe na fatia de 8 min do pipeline (src/pipeline/progress.js),
  // que corta a chamada no tempo restante e retoma na fatia seguinte.
  aiRequestTimeoutMs: Number(process.env.AI_REQUEST_TIMEOUT_MS || 180000),
  aiRetryMax: Number(process.env.AI_RETRY_MAX || 2),
  aiSaveRawResponse: String(process.env.AI_SAVE_RAW_RESPONSE || 'false').toLowerCase() === 'true',
  nvidiaApiKey: process.env.NVIDIA_API_KEY || '',
  nvidiaBaseUrl: process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1',
  // Catalogo NVIDIA NIM tem alta rotatividade de modelos gratuitos -- 2a vez
  // que o padrao morre: meta/llama-3.1-70b-instruct (fim de vida 26/08/2026)
  // -> openai/gpt-oss-120b (fim de vida 03/09/2026, sobreviveu ~1 semana) ->
  // moonshotai/kimi-k3. Candidatos testados no dia da troca: gpt-oss-20b (200
  // OK mas devolve so `reasoning`, `content` vem null -- quebra o parser),
  // mistral-nemotron (500, instavel), nemotron-nano-3-30b-a3b (404, sem
  // entitlement na conta). kimi-k3: JSON limpo em `content`, reasoning
  // separado em `reasoning_content`, validado com prompt real de producao
  // (validar-produtos-ia.js, vereditos corretos). Se morrer de novo, o
  // diagnostico e sempre o mesmo: rodar scripts/ai-status.js ou testar
  // https://integrate.api.nvidia.com/v1/models direto (a SDK openai esconde
  // o corpo do erro 410 -- só um fetch cru revela "reached its end of life").
  // 24/09/2026: kimi-k3 nao morreu mas ficou inviavel -- ~80s pra responder
  // um JSON trivial, estourava o timeout de 120s em resumo real (ciclos de 9h
  // com 22-28/30 erros). Troca pra nemotron-3-super-120b-a12b: 1,4s trivial,
  // 34-41s em resumo real, JSON limpo. Descartados no mesmo teste: glm-5.3
  // (rapido no trivial, travou no resumo real), deepseek-v4.1-flash e
  // glm-5.3-flash (timeout 150s), kimi-k2.6/mistral-large-2 (404 na conta).
  // 20/10/2026: nemotron-3-super passou a responder 404 ("Function ... Not found for account") para
  // a chave local E para a da VM; /v1/models ainda o listava (listagem != acesso). Ultima resposta
  // boa em producao: 08:05Z. Teste com o prompt real de resumo (buildDocumentSummaryPrompt, 3 docs
  // publicos de 2,4k a 10k caracteres, timeout 120s, sem retry): nemotron-3-ultra-550b-a55b 3/3
  // validos (34/46/94s), nemotron-3.5-super-vl-120b-a12b 3/3 (31/80/107s, mais lento nos medios),
  // nemotron-3.5-lightning-30b 1/3, gemma-4-31b-it 1/3, glm-5.3 0/3 (timeouts). 404 na conta:
  // nemotron-nano-3-30b, kimi-k2.6, mistral-large(-2), llama-3.1-nemotron-70b/51b/ultra-253b,
  // nemotron-4-340b. gpt-oss-20b responde 200 mas so com `reasoning` (quebra o parser). Os dois
  // melhores levam ~94-107s no documento de 10k, perto do timeout de 120s (subiu para 180s em 22/10).
  // 20/12/2026: a função hospedada do nemotron-3-ultra degradou na NVIDIA
  // (HTTP 400 "DEGRADED function cannot be invoked", relatos públicos em
  // 19-20/12; último resumo ok em produção em 10/12 e falhas rápidas em
  // massa de anexo-summary/items/integrated a partir de 19/12). Padrão passa
  // ao segundo colocado do teste de 20/10, nemotron-3.5-super-vl-120b-a12b
  // (3/3 válidos), que é também o substituto recomendado para o ultra.
  // Se a VM tiver NVIDIA_MODEL no .env, ele continua tendo precedência:
  // nesse caso trocar lá também (ou remover a linha) e reiniciar o serviço.
  nvidiaModel: process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  // Override opcional: modelo mais forte só para a investigação de
  // descobertas (menor volume, mais exige julgamento) — sem mexer no modelo
  // padrão usado por resumo/leitura simples/anexo. Vazio = usa nvidiaModel.
  nvidiaModelInvestigacao: process.env.NVIDIA_MODEL_INVESTIGACAO || null,
  // baai/bge-m3 foi aposentado na NVIDIA (410 Gone, spike S2 de 15/10/2026); 2048 dimensões.
  // Perguntas do cidadão (RAG): desligado por padrão até o índice vetorial existir na VM.
  aiAskEnabled: String(process.env.AI_ASK_ENABLED || 'false').toLowerCase() === 'true',
  aiVectorDbPath: process.env.AI_VECTOR_DB_PATH || 'data/ia-vetorial.db',
  aiAskQuantizacao: process.env.AI_ASK_QUANTIZACAO || 'int8',
  aiAskEmbedDims: numeroOuPadrao(process.env.AI_ASK_EMBED_DIMS, 2048),
  // Cosseno mínimo para um trecho entrar no contexto. Calibrar com o eval do modelo real.
  aiAskLimiar: numeroOuPadrao(process.env.AI_ASK_LIMIAR, 0.2),
  aiAskDailyLimit: numeroOuPadrao(process.env.AI_ASK_DAILY_LIMIT, 300),
  nvidiaEmbedModel: process.env.NVIDIA_EMBED_MODEL || 'nvidia/nemotron-3-embed-1b',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
  groqApiKey: process.env.GROQ_API_KEY || '',
  groqModel: process.env.GROQ_MODEL || 'llama-3.1-70b-versatile',

  // Scheduler de coletas
  collectionSchedulerEnabled: String(process.env.COLLECTION_SCHEDULER_ENABLED || 'true').toLowerCase() !== 'false',
  // Intervalo mínimo entre coletas automáticas (horas)
  collectionSchedulerIntervalHours: Number(process.env.COLLECTION_SCHEDULER_INTERVAL_HOURS || 12),
  // Com que frequência o scheduler verifica se é hora de coletar (ms)
  collectionSchedulerCheckMs: Number(process.env.COLLECTION_SCHEDULER_CHECK_MS || 60 * 60 * 1000),

  // Scheduler diário — transparência (despesas + receitas), PNCP, fornecedores
  dailySchedulerEnabled: String(process.env.DAILY_SCHEDULER_ENABLED || 'true').toLowerCase() !== 'false',
  dailySchedulerCheckMs: Number(process.env.DAILY_SCHEDULER_CHECK_MS || 30 * 60 * 1000),
  dailySchedulerTransparenciaIntervalHoras: Number(process.env.DAILY_SCHEDULER_TRANSPARENCIA_INTERVAL_H || 24),
  dailySchedulerPncpIntervalHoras: Number(process.env.DAILY_SCHEDULER_PNCP_INTERVAL_H || 168),
  // Validação de deep-links do Portal da Transparência: mensal (720h) --
  // detecta se o portal mudou o contrato de URL, amostra pequena de propósito
  // (backlog dizia "rodar manual/mensal até integrar ao scheduler").
  dailySchedulerDeepLinksIntervalHoras: Number(process.env.DAILY_SCHEDULER_DEEP_LINKS_INTERVAL_H || 720),
  dailySchedulerDeepLinksPorGrupo: Number(process.env.DAILY_SCHEDULER_DEEP_LINKS_POR_GRUPO || 1),

  // Scheduler de IA — processa resumos pendentes em ciclos controlados
  aiSchedulerEnabled: String(process.env.AI_SCHEDULER_ENABLED || 'true').toLowerCase() !== 'false',
  // Docs processados por ciclo (concorrencia=1, sequencial)
  aiSchedulerDocsPerCycle: Number(process.env.AI_SCHEDULER_DOCS_PER_CYCLE || 30),
  // Delay entre documentos no mesmo ciclo (ms) — evita rate limit
  aiSchedulerDelayBetweenDocsMs: Number(process.env.AI_SCHEDULER_DELAY_BETWEEN_DOCS_MS || 10_000),
  // Intervalo entre ciclos (ms) — padrão 4h → 6 ciclos/dia × 30 docs = 180 docs/dia
  aiSchedulerIntervalMs: Number(process.env.AI_SCHEDULER_INTERVAL_MS || 4 * 60 * 60 * 1000),

  // Gerador de alertas de inteligência
  alertasEnabled: String(process.env.ALERTAS_ENABLED || 'true').toLowerCase() !== 'false',
  alertasSchedulerEnabled: String(process.env.ALERTAS_SCHEDULER_ENABLED || 'true').toLowerCase() !== 'false',
  alertasMinRepeticao: Number(process.env.ALERTAS_MIN_REPETICAO || 2),
  alertasValorThreshold: Number(process.env.ALERTAS_VALOR_THRESHOLD || 500000),
  alertasLimitePorCiclo: Number(process.env.ALERTAS_LIMITE_POR_CICLO || 200),
  descobertasSchedulerEnabled: String(process.env.DESCOBERTAS_SCHEDULER_ENABLED || 'true').toLowerCase() !== 'false',
  descobertasSchedulerHour: Number(process.env.DESCOBERTAS_SCHEDULER_HOUR || 6),
  descobertasSchedulerCheckMs: Number(process.env.DESCOBERTAS_SCHEDULER_CHECK_MS || 30 * 60 * 1000),
  descobertasFatosLimitePorCiclo: Number(process.env.DESCOBERTAS_FATOS_LIMITE_POR_CICLO || 5000),
  descobertasInvestigacaoSchedulerEnabled: String(process.env.DESCOBERTAS_INVESTIGACAO_SCHEDULER_ENABLED || 'true').toLowerCase() !== 'false',
  descobertasInvestigacaoIntervalMs: Number(process.env.DESCOBERTAS_INVESTIGACAO_INTERVAL_MS || 60 * 60 * 1000),
  descobertasInvestigacaoPorCiclo: Number(process.env.DESCOBERTAS_INVESTIGACAO_POR_CICLO || 4),
  descobertasInvestigacaoDelayMs: Number(process.env.DESCOBERTAS_INVESTIGACAO_DELAY_MS || 15_000),
  // Portal da Transparência (SH3): primeiro exercício coletado. API tem dados
  // desde 2019 (probe 16/16 janelas ok — scripts/testar-sh3-anos-anteriores.js).
  transparenciaAnoInicio: Number(process.env.TRANSPARENCIA_ANO_INICIO || 2019),
  // Folha salarial: mesmo portal, mas o seletor de exercício da tela /Folha
  // oferece desde 2013 — sem o mesmo motivo pra atrasar o início (volume é
  // baixo, ~1MB de CSV por ano).
  folhaAnoInicio: Number(process.env.FOLHA_ANO_INICIO || 2013)
};
