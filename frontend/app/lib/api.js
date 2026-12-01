import { fetchComRetry, descreverErroDeRede } from '../../lib/fetch-retry';
import { criarUltimoBom } from '../../lib/ultimo-bom';
import { cabecalhoFrontendSsr } from '../../lib/frontend-token';

const backendApiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api';
const adminProxyUrl = '/api/admin-proxy';

export const apiUrl = typeof window === 'undefined' ? backendApiUrl : adminProxyUrl;

// Rotas que precisam sempre do dado mais recente (admin, jobs, status ao vivo).
// As demais (dados públicos do acervo/transparência) são cacheadas com ISR para
// que a navegação seja instantânea e não re-bata na API a cada clique.
const PREFIXOS_SEM_CACHE = ['/admin', '/alertas', '/coletas', '/ia/resumos', '/scheduler'];
const PREFIXOS_PROTEGIDOS = [
  '/admin',
  '/coletas',
  '/ia/',
  '/scheduler',
  '/cobertura/prefeitura',
  '/inteligencia/auditoria',
  '/alertas/config',
  '/alertas/gerar',
  '/anexos/resumos/jobs'
];
const REVALIDATE_PADRAO_S = 120;

function isProtectedApiPath(path) {
  return PREFIXOS_PROTEGIDOS.some((prefixo) => path.startsWith(prefixo));
}

function buildRequestUrl(path, { forceProxy = false } = {}) {
  if (typeof window !== 'undefined' && (forceProxy || isProtectedApiPath(path))) {
    return `${adminProxyUrl}${path}`;
  }
  return `${backendApiUrl}${path}`;
}

// No servidor (server components), o fetch nao herda os cookies da requisicao.
// Encaminha a sessao admin do usuario logado para que os reads protegidos
// (ex: historico de coletas) autentiquem pela sessao — sem exigir Basic auth.
async function getServerCookieHeader() {
  try {
    // Import dinâmico: next/headers é server-only e só é alcançado no servidor.
    const { cookies } = await import('next/headers');
    const todos = (await cookies()).getAll();
    if (!todos.length) return null;
    return todos.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch {
    return null;
  }
}

async function buildRequestHeaders(path, headers = {}) {
  const finalHeaders = { ...cabecalhoFrontendSsr(), ...headers };
  if (typeof window === 'undefined' && isProtectedApiPath(path) && !finalHeaders.Authorization) {
    const cookie = await getServerCookieHeader();
    if (cookie) {
      finalHeaders.Cookie = cookie;
    }
  }
  return finalHeaders;
}

async function doFetchJson(path, cacheOpts) {
  const url = buildRequestUrl(path);
  let response;

  try {
    response = await fetchComRetry(url, {
      ...cacheOpts,
      headers: await buildRequestHeaders(path)
    });
  } catch (error) {
    throw new Error(`Falha ao conectar na API ${url}: ${descreverErroDeRede(error)}`, {
      cause: error
    });
  }

  if (!response.ok) {
    let detail = '';

    try {
      const body = await response.json();
      detail = body?.error ? `: ${body.error}` : '';
    } catch {
      detail = '';
    }

    throw new Error(`Falha ao carregar ${path} (${response.status})${detail}`);
  }

  return response.json();
}

// Achado real 17/09/2026: quase toda pagina publica usa `dynamic =
// 'force-dynamic'` (necessario -- sem ele o build tenta prerenderizar contra
// a API, que nao existe em CI, e quebra; testado ao vivo, nao e' teoria).
// Mas force-dynamic tambem zera `next.revalidate` de TODO fetch da rota,
// deixando o cache de baixo (`{ next: { revalidate } }` alguns paragrafos
// acima) sem efeito nenhum -- todo visitante (inclusive crawler, que gerava
// rajadas de 6+ req/6s em /acervo/legislacao/transparencia) batia direto na
// API numa VM de 954MB. unstable_cache e' uma camada de cache separada da
// do fetch(), nao afetada por force-dynamic -- e' o jeito certo de cachear
// dado numa rota forcadamente dinamica. So no servidor (next/cache e'
// server-only, mesmo motivo do import dinamico de next/headers acima).
// Falha de rede pode reutilizar o último dado bom por até 30 min, com eventos
// de degradação/recuperação. HTTP/parsing e dados mais antigos voltam a falhar.
const lerComFallback = criarUltimoBom();

async function fetchJsonCacheado(path, cacheOpts, revalidate) {
  const { unstable_cache } = await import('next/cache');
  const cached = unstable_cache(
    () => lerComFallback(path, () => doFetchJson(path, cacheOpts)),
    [path],
    { revalidate }
  );
  return cached();
}

async function fetchJson(path, { revalidate = REVALIDATE_PADRAO_S } = {}) {
  const semCache = PREFIXOS_SEM_CACHE.some((prefixo) => path.startsWith(prefixo));
  const cacheOpts = semCache ? { cache: 'no-store' } : { next: { revalidate } };

  // unstable_cache nao permite ler cookies() dentro do escopo cacheado (doc
  // oficial) -- rotas protegidas passam Cookie via buildRequestHeaders, entao
  // nunca podem entrar no caminho cacheado, mesmo as que nao estao em
  // PREFIXOS_SEM_CACHE (ex.: /cobertura/prefeitura, /inteligencia/auditoria).
  const podeCachear = !semCache && !isProtectedApiPath(path) && typeof window === 'undefined';
  if (podeCachear) {
    return fetchJsonCacheado(path, cacheOpts, revalidate);
  }
  return doFetchJson(path, cacheOpts);
}

async function postJson(path, body = {}) {
  const url = buildRequestUrl(path, { forceProxy: true });
  let response;

  try {
    response = await fetch(url, {
      method: 'POST',
      headers: await buildRequestHeaders(path, {
        'Content-Type': 'application/json'
      }),
      body: JSON.stringify(body),
      cache: 'no-store'
    });
  } catch (error) {
    throw new Error(`Falha ao conectar na API ${url}: ${error.message}`);
  }

  if (!response.ok) {
    let detail = '';

    try {
      const responseBody = await response.json();
      detail = responseBody?.error ? `: ${responseBody.error}` : '';
    } catch {
      detail = '';
    }

    throw new Error(`Falha ao enviar ${path} (${response.status})${detail}`);
  }

  return response.json();
}

async function patchJson(path, body = {}) {
  const response = await fetch(buildRequestUrl(path, { forceProxy: true }), {
    method: 'PATCH',
    headers: await buildRequestHeaders(path, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  if (!response.ok) {
    let detail = '';
    try {
      const responseBody = await response.json();
      detail = responseBody?.error ? `: ${responseBody.error}` : '';
    } catch {
      detail = '';
    }
    throw new Error(`Falha ao atualizar ${path} (${response.status})${detail}`);
  }
  return response.json();
}

function emptyList(params = {}) {
  return {
    total: 0,
    pagina: Number(params.pagina || 1),
    limite: Number(params.limite || 20),
    dados: []
  };
}

function emptyEstatisticas() {
  return {
    total_documentos: 0,
    total_licitacoes: 0,
    publicacoes_recentes: 0,
    valor_estimado_total: 0,
    ultima_coleta: null,
    por_ano: [],
    por_fonte: [],
    por_tipo: [],
    qualidade_por_ano: [],
    qualidade_por_fonte: [],
    qualidade_por_tipo: [],
    licitacoes_por_ano: [],
    licitacoes_ano_corrente: null,
    qualidade_dados: {
      sem_pdf: 0,
      erro_pdf: 0,
      sem_data: 0
    },
    status_fontes: []
  };
}

function emptyProdutos(params = {}) {
  return {
    total: 0,
    pagina: Number(params.pagina || 1),
    limite: Number(params.limite || 20),
    dados: []
  };
}

function emptyAnaliseAnual(ano) {
  return {
    filtros: { ano: ano ? Number(ano) : null },
    licitacoes: { total: 0, modalidades: [] },
    produtos: {
      total: 0,
      documentos_com_produtos: 0,
      com_preco_estimado: 0,
      com_preco_final: 0,
      com_preco_final_calculavel: 0,
      com_valor_unitario_final: 0,
      com_valor_total_final: 0,
      com_valor_lote_final: 0,
      com_valor_global_final: 0,
      com_fornecedor: 0,
      sem_validacao: 0,
      valor_estimado_total_identificado: 0,
      valor_final_total_identificado: 0,
      valor_lote_total_identificado: 0,
      valor_global_total_identificado: 0
    },
    modalidades: [],
    fornecedores: [],
    origens: [],
    validacoes: [],
    lacunas: [],
    produtos_recentes: []
  };
}

async function tryFetchJson(path) {
  try {
    return await fetchJson(path);
  } catch {
    return null;
  }
}

export function buildQuery(params = {}) {
  const search = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  });

  const query = search.toString();
  return query ? `?${query}` : '';
}

export function fetchDocumentos(params = {}) {
  return fetchJson(`/documentos${buildQuery(params)}`);
}

export function fetchSitemapDocumentos() {
  return fetchJson('/sitemap/documentos');
}

export function fetchDocumento(id) {
  return fetchJson(`/documentos/${id}`);
}

export function fetchDocumentoAnexos(id) {
  return fetchJson(`/documentos/${id}/anexos`);
}

export function fetchAnexo(id) {
  return fetchJson(`/anexos/${id}`);
}

export function fetchLicitacoes(params = {}) {
  return fetchJson(`/licitacoes${buildQuery(params)}`).catch(async () => {
    const fallback = await fetchDocumentos({
      ...params,
      tipo: 'edital'
    }).catch(() => emptyList(params));

    return {
      ...fallback,
      dados: fallback.dados.map((item) => ({
        ...item,
        licitacao_detalhes: item.licitacao_detalhes || {
          modalidade:
            item.dados_extras?.licitacao?.modalidade ||
            item.dados_extras?.campos?.['Modalidade nº'] ||
            item.dados_extras?.campos?.['Modalidade n�'] ||
            null,
          status: null,
          vencedor_nome: null,
          vencedor_cnpj: null,
          valor_final: null,
          numero_pncp: null,
          data_homologacao: null
        }
      }))
    };
  });
}

export function fetchLicitacaoAnaliseAnual(params = {}) {
  return fetchJson(`/licitacoes/analise-anual${buildQuery(params)}`).catch(() =>
    emptyAnaliseAnual(params.ano)
  );
}

export function fetchLicitacaoProdutos(params = {}) {
  return fetchJson(`/licitacoes/produtos${buildQuery(params)}`).catch(() => emptyProdutos(params));
}

export function fetchDocumentoProdutos(id) {
  return fetchJson(`/licitacoes/${id}/produtos`).catch(() => emptyProdutos({ limite: 100 }));
}

export async function fetchDocumentoEmpenhos(id) {
  try {
    return await fetchJson(`/documentos/${id}/empenhos`);
  } catch {
    return { resumo: null, empenhos: [] };
  }
}

export async function fetchTransparenciaResumo(params = {}) {
  try {
    return await fetchJson(`/transparencia/resumo${buildQuery(params)}`, { revalidate: 600 });
  } catch {
    return null;
  }
}

export function fetchEmpenho(id) {
  return fetchJson(`/empenhos/${id}`).catch(() => null);
}

export function fetchTransparenciaGastos(params = {}) {
  return fetchJson(`/transparencia/gastos${buildQuery(params)}`, { revalidate: 600 }).catch(() => null);
}

export function fetchTransparenciaFinalidades(params = {}) {
  return fetchJson(`/transparencia/finalidades${buildQuery(params)}`).catch(() => null);
}

export function fetchTransparenciaFinalidade(classe, params = {}) {
  return fetchJson(`/transparencia/finalidades/${classe}${buildQuery(params)}`).catch(() => null);
}

export function fetchFilaPagamentos(params = {}) {
  return fetchJson(`/transparencia/fila-pagamentos${buildQuery(params)}`).catch(() => null);
}

const SECAO_BUSCA_VAZIA = { total: 0, dados: [] };

export function fetchBuscaUnificada(q) {
  return fetchJson(`/busca/unificada${buildQuery({ q })}`).catch(() => ({
    q,
    documentos: { ...SECAO_BUSCA_VAZIA },
    empenhos: { ...SECAO_BUSCA_VAZIA },
    credores: { ...SECAO_BUSCA_VAZIA },
  }));
}

export function fetchTransparenciaCategoria(slug, params = {}) {
  return fetchJson(`/transparencia/categoria/${slug}${buildQuery(params)}`).catch(() => null);
}

export function fetchTransparenciaDespesas(params = {}) {
  return fetchJson(`/transparencia/despesas${buildQuery(params)}`).catch(() => ({
    total: 0,
    pagina: 1,
    limite: 50,
    dados: []
  }));
}

export function fetchTransparenciaFolhaServidores(params = {}) {
  return fetchJson(`/transparencia/folha/servidores${buildQuery(params)}`).catch(() => ({
    total: 0,
    pagina: 1,
    limite: 50,
    dados: []
  }));
}

export function fetchFolhaServidorDossie(vinculo, matricula) {
  return fetchJson(`/transparencia/folha/servidores/${vinculo}/${matricula}`).catch(() => null);
}

export function fetchTransparenciaFolhaResumo(params = {}) {
  return fetchJson(`/transparencia/folha/resumo${buildQuery(params)}`).catch(() => []);
}

export function fetchCamaraProjetos(params = {}) {
  return fetchJson(`/camara/projetos${buildQuery(params)}`).catch(() => ({
    total: 0,
    pagina: 1,
    limite: 30,
    dados: []
  }));
}

export function fetchCamaraProjetoDossie(id) {
  return fetchJson(`/camara/projetos/${id}`).catch(() => null);
}

export function fetchCamaraSessoes() {
  return fetchJson('/camara/sessoes').catch(() => ({ sessoes: [], cobertura: null }));
}

export function fetchCamaraSessao(id) {
  return fetchJson(`/camara/sessoes/${id}`).catch(() => null);
}

export function fetchCamaraVereadores() {
  return fetchJson('/camara/vereadores').catch(() => []);
}

export function fetchCamaraVereadorDossie(intPes) {
  return fetchJson(`/camara/vereadores/${intPes}`).catch(() => null);
}

export function fetchEstatisticas() {
  return fetchJson('/estatisticas', { revalidate: 600 }).catch(async () => {
    const [documentos, licitacoes, coletas] = await Promise.all([
      fetchDocumentos({ limite: 1 }).catch(() => emptyList({ limite: 1 })),
      fetchDocumentos({ tipo: 'edital', limite: 1 }).catch(() => emptyList({ limite: 1 })),
      tryFetchJson('/coletas/log?limite=10')
    ]);

    const logs = coletas?.dados || [];
    const statusMap = new Map();

    logs.forEach((item) => {
      if (!statusMap.has(item.fonte)) {
        statusMap.set(item.fonte, item);
      }
    });

    return {
      total_documentos: documentos.total || 0,
      total_licitacoes: licitacoes.total || 0,
      publicacoes_recentes: 0,
      valor_estimado_total: 0,
      ultima_coleta: logs[0]
        ? {
          fonte: logs[0].fonte,
          fim: logs[0].fim,
          status: logs[0].status
        }
        : null,
      por_fonte: [],
      por_ano: [],
      por_tipo: [],
      qualidade_por_ano: [],
      qualidade_por_fonte: [],
      qualidade_por_tipo: [],
      licitacoes_por_ano: [],
      licitacoes_ano_corrente: null,
      qualidade_dados: {
        sem_pdf: 0,
        erro_pdf: 0,
        sem_data: 0
      },
      status_fontes: Array.from(statusMap.values()).map((item) => ({
        fonte: item.fonte,
        status: item.status,
        fim: item.fim,
        itens_novos: item.itens_novos,
        itens_atualizados: item.itens_atualizados,
        itens_com_erro: item.itens_com_erro
      }))
    };
  });
}

export function fetchPainelCidadao() {
  return fetchJson('/painel-cidadao', { revalidate: 600 }).catch(async () => {
    const [estatisticas, licitacoes, coletas] = await Promise.all([
      fetchEstatisticas().catch(() => emptyEstatisticas()),
      fetchLicitacoes({ limite: 5 }).catch(() => emptyList({ limite: 5 })),
      fetchColetas({ limite: 5 }).catch(() => ({ dados: [] }))
    ]);

    return {
      resumo: {
        total_documentos: estatisticas.total_documentos,
        total_licitacoes: estatisticas.total_licitacoes,
        publicacoes_recentes: estatisticas.publicacoes_recentes,
        valor_estimado_total: estatisticas.valor_estimado_total,
        ultima_coleta: estatisticas.ultima_coleta
      },
      // listDocumentos ordena por ano, não por publicação (§11.2): sem o endpoint, a home esconde o bloco.
      publicacoes_recentes: [],
      licitacoes_recentes: licitacoes.dados,
      licitacoes_ano_corrente: estatisticas.licitacoes_ano_corrente || null,
      anos: estatisticas.por_ano || [],
      fontes: estatisticas.por_fonte || [],
      qualidade_por_ano: estatisticas.qualidade_por_ano || [],
      qualidade_por_fonte: estatisticas.qualidade_por_fonte || [],
      qualidade_por_tipo: estatisticas.qualidade_por_tipo || [],
      ultimas_coletas: coletas.dados || [],
      alertas_qualidade: [
        {
          tipo: 'sem_pdf',
          titulo: 'Documentos sem PDF',
          total: estatisticas.qualidade_dados?.sem_pdf || 0,
          descricao: 'Registros com fonte oficial, mas sem arquivo PDF vinculado.'
        },
        {
          tipo: 'erro_pdf',
          titulo: 'PDFs com falha de leitura',
          total: estatisticas.qualidade_dados?.erro_pdf || 0,
          descricao: 'Documentos encontrados em que o texto do PDF nao foi extraido corretamente.'
        },
        {
          tipo: 'sem_data',
          titulo: 'Registros sem data',
          total: estatisticas.qualidade_dados?.sem_data || 0,
          descricao: 'Itens em que a data de publicacao nao foi identificada.'
        }
      ]
    };
  });
}

export function fetchColetas(params = {}) {
  return fetchJson(`/coletas/log${buildQuery(params)}`);
}

export function fetchColetaAtualizacaoStatus() {
  return fetchJson('/coletas/atualizacao/status');
}

export function syncPrefeituraOnPortalOpen() {
  return postJson('/coletas/sincronizar-prefeitura').catch(() => ({
    status: 'indisponivel',
    coleta: {
      started: false,
      motivo: 'verificacao_indisponivel'
    },
    areas: [],
    erros: []
  }));
}

export function fetchCoberturaPrefeitura(params = {}) {
  return fetchJson(`/cobertura/prefeitura${buildQuery(params)}`);
}

export function fetchResumoIaStatus(params = {}) {
  return fetchJson(`/ia/resumos/status${buildQuery(params)}`);
}

export function fetchResumoIaJobs(params = {}) {
  return fetchJson(`/ia/resumos/jobs${buildQuery(params)}`);
}

export function fetchAnalisesResumos(params = {}) {
  return fetchJson(`/analises/resumos${buildQuery(params)}`);
}

export function fetchAuditoria(params = {}) {
  return fetchJson(`/inteligencia/auditoria${buildQuery(params)}`);
}

export function fetchFornecedoresRanking(params = {}) {
  return fetchJson(`/inteligencia/fornecedores${buildQuery(params)}`);
}

export function fetchInteligenciaPanorama() {
  return fetchJson('/inteligencia/panorama', { revalidate: 600 });
}

// ── Alertas de inteligência ──────────────────────────────────────────────
export function fetchAlertas(params = {}) {
  return fetchJson(`/alertas${buildQuery(params)}`);
}

export function fetchAlertasAdmin(params = {}) {
  return fetchJson(`/admin/alertas${buildQuery(params)}`, { revalidate: 0 });
}

export function fetchAlertasDestaques(limite = 5, tiposDocumento) {
  const query = tiposDocumento ? `&tipos_documento=${encodeURIComponent(tiposDocumento)}` : '';
  return fetchJson(`/alertas/destaques?limite=${limite}${query}`);
}

export function fetchAlerta(id) {
  return fetchJson(`/alertas/${id}`);
}

export function fetchAlertaAdmin(id) {
  return fetchJson(`/admin/alertas/${id}`, { revalidate: 0 });
}

export function fetchAlertasStats() {
  return fetchJson('/alertas/stats');
}

export function fetchAlertasAdminStats() {
  return fetchJson('/admin/alertas/stats', { revalidate: 0 });
}

export function fetchAlertasConfig() {
  return fetchJson('/alertas/config');
}

export async function updateAlertaStatus(id, status) {
  return patchJson(`/alertas/${id}`, { status });
}

export async function updateAlertaEditorial(id, estado, { motivos = [], nota = '', conferidos = [] } = {}) {
  return patchJson(`/admin/alertas/${id}/editorial`, { estado, motivos, nota, conferidos });
}

export async function reprocessarAlerta(id, { dryRun = false } = {}) {
  return postJson(`/admin/alertas/${id}/reprocessar`, { dryRun });
}

export async function updateAlertaConfig(chave, valor, descricao = null) {
  return patchJson('/alertas/config', { chave, valor, descricao });
}

export async function gerarAlertasManual({ since, dryRun, limite, full } = {}) {
  return postJson('/alertas/gerar', { since, dryRun, limite, full });
}

export function fetchSchedulerStatus() {
  return fetchJson('/scheduler/status');
}

// ── Busca FTS ────────────────────────────────────────────────────────────────

export function fetchBusca(params = {}) {
  return fetchJson(`/busca${buildQuery(params)}`).catch(() => ({
    total: 0, pagina: 1, limite: 20, dados: [], query_usada: null,
  }));
}

// ── Credores ─────────────────────────────────────────────────────────────────

export function fetchCredores(params = {}) {
  return fetchJson(`/credores${buildQuery(params)}`).catch(() => ({
    total: 0, pagina: 1, limite: 50, dados: [],
  }));
}

export function fetchCredorProfile(cnpj) {
  return fetchJson(`/credores/${cnpj}`).catch(() => null);
}

// ── Inteligência financeira (B1-B4) ─────────────────────────────────────────

export function fetchInteligenciaFinanceira(exercicio) {
  const q = exercicio ? `?exercicio=${exercicio}` : '';
  return fetchJson(`/inteligencia${q}`).catch(() => null);
}

export function fetchConcentracaoCredores(exercicio) {
  const q = exercicio ? `?exercicio=${exercicio}` : '';
  return fetchJson(`/inteligencia/concentracao${q}`).catch(() => null);
}

export function fetchAnomaliasEmpenhos(exercicio) {
  const q = exercicio ? `?exercicio=${exercicio}` : '';
  return fetchJson(`/inteligencia/anomalias${q}`).catch(() => null);
}

export function fetchEvolucaoFuncoes() {
  return fetchJson('/inteligencia/evolucao').catch(() => null);
}

export function fetchRankingPorFuncao(exercicio, topN) {
  const params = {};
  if (exercicio) params.exercicio = exercicio;
  if (topN) params.topN = topN;
  return fetchJson(`/inteligencia/ranking${buildQuery(params)}`).catch(() => null);
}

// ── Admin observabilidade ─────────────────────────────────────────────────────

export function fetchAdminStatus() {
  return fetchJson('/admin/status');
}

export function triggerAdminAction(acao) {
  return postJson(`/admin/trigger/${acao}`);
}

export function fetchAdminFerramentas() {
  return fetchJson('/admin/ferramentas', { revalidate: 0 });
}

// ── Revisão de produtos extraídos (curadoria de qualidade) ────────────────────

export function fetchProdutosRevisaoResumo() {
  return fetchJson('/admin/produtos-revisao/resumo').catch(() => null);
}

export function fetchProdutosRevisao(params = {}) {
  return fetchJson(`/admin/produtos-revisao${buildQuery(params)}`).catch(() => ({
    total: 0,
    itens: [],
  }));
}

export function setProdutoRevisaoStatus(id, status) {
  return patchJson(`/admin/produtos-revisao/${id}`, { status });
}

export function validarProdutosEmLote(body = {}) {
  return postJson('/admin/produtos-revisao/validar-lote', body);
}

// ── Comparação histórica de preços (3.3) ──────────────────────────────────────

export function fetchProdutosGruposComparaveis(params = {}) {
  return fetchJson(`/produtos/grupos-comparaveis${buildQuery(params)}`).catch(() => ({ dados: [] }));
}

export function fetchEvolucaoPrecoGrupo(id) {
  return fetchJson(`/produtos/grupos/${id}/evolucao`).catch(() => null);
}

export function fetchCoberturaPorAno() {
  return fetchJson('/inteligencia/cobertura').catch(() => ({ dados: [] }));
}

// ── Emendas Parlamentares ─────────────────────────────────────────────────────

export function fetchEmendas(params = {}) {
  return fetchJson(`/emendas${buildQuery(params)}`).catch(() => ({ emendas: [], total: 0 }));
}

export function fetchEmendaTotaisPorAno() {
  return fetchJson('/emendas/totais-por-ano').catch(() => []);
}

export function fetchEmendaParlamentares(params = {}) {
  return fetchJson(`/emendas/parlamentares${buildQuery(params)}`).catch(() => []);
}

export function fetchEmenda(id) {
  return fetchJson(`/emendas/${id}`).catch(() => null);
}

export const __apiSecurityInternals = {
  buildRequestUrl,
  isProtectedApiPath
};
