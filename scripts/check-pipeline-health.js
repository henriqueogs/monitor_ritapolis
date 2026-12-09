'use strict';

// Lê o JSON de GET /api/saude/pipeline (stdin), imprime um resumo e sai com
// código 1 quando status=alerta — usado pelo workflow pipeline-health.yml.

function main(raw) {
  let saude;
  try {
    saude = JSON.parse(raw);
  } catch (err) {
    console.error(`Resposta inválida do endpoint de saúde: ${err.message}`);
    process.exit(1);
  }
  const d = saude.documentos_recentes || {};
  const ia = saude.ia || {};
  console.log(`status=${saude.status} motivos=${(saude.motivos || []).join(',') || '-'}`);
  console.log(`avisos=${(saude.avisos || []).join(',') || '-'} fila=${JSON.stringify(saude.pipeline?.waiting || null)}`);
  console.log(`ultimo_resumo_ok=${ia.ultimo_resumo_ok?.em || 'nunca'} modelo=${ia.ultimo_resumo_ok?.modelo || '-'}`);
  console.log(`ultimo_erro=${ia.ultimo_erro?.em || '-'} categoria=${ia.ultimo_erro?.categoria || '-'}`);
  console.log(`ultimo_ciclo=${ia.scheduler?.ultimo_ciclo || '-'} resultado=${JSON.stringify(ia.scheduler?.ultimo_resultado || null)}`);
  console.log(`recentes(${d.janela_dias}d desde ${d.desde}): com_texto=${d.total_com_texto} sem_resumo=${d.sem_resumo} sem_texto=${d.sem_texto} mais_antigo_sem_resumo=${d.mais_antigo_sem_resumo || '-'}`);
  if (saude.campanha) {
    const c = saude.campanha;
    console.log(`campanha: docs_24h=${c.docs_24h}/${c.limite_docs_dia} pendentes=${c.pendentes} sem_resumo_com_texto=${c.sem_resumo_com_texto} ultima_execucao=${c.ultima_execucao || '-'} 429_24h=${c.erros_limite_provider_24h}`);
  }
  // Só id, etapa e categoria (o endpoint público já não expõe o texto do erro).
  const p = saude.pipeline;
  if (p?.failures?.length) {
    console.log(`tarefas_com_falha: reais=${p.falhas_reais} aguardando_revisao=${p.aguardando_revisao}`);
    if (p.failure_counts?.length) {
      console.log(`falhas_por_categoria: ${p.failure_counts.map(f => `${f.categoria}=${f.total}`).join(' ')}`);
    }
    for (const f of p.failures) {
      console.log(`  falha id=${f.id} etapa=${f.kind} categoria=${f.categoria}` +
        (f.documento_id ? ` documento=${f.documento_id}` : '') +
        (f.tentativas !== undefined ? ` tentativas=${f.tentativas}` : '') +
        (f.retomada_manual ? ' ja_retomada' : ''));
    }
  }
  // Arquivo acima do teto de download: só a URL; o processamento é local (docs/DEPLOY.md).
  for (const a of saude.arquivos_grandes || []) {
    console.log(`arquivo_grande url=${a.url} revisao_ate=${a.revisao_ate}`);
  }
  if (saude.arquivos_grandes?.length) {
    console.log('  processar localmente (OCR de PDF: scripts/ocr-pdf-grande.js) e subir com aplicar-ocr-exportado.js; ver docs/DEPLOY.md');
  }
  if (saude.status !== 'ok') {
    console.error('::error::Pipeline de IA em alerta — ver motivos acima.');
    process.exit(1);
  }
}

let entrada = '';
process.stdin.on('data', (c) => { entrada += c; });
process.stdin.on('end', () => main(entrada));
