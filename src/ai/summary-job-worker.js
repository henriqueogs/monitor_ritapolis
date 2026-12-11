const logger = require('../logger');
const {
  finishResumoAiJobError,
  finishResumoAiJobOk,
  getNextPendingResumoAiJob,
  getResumoAiByDocumentoHash,
  markResumoAiJobProcessing,
  recoverStaleResumoAiJobs,
  estruturarProdutosDeResumoAi,
} = require('../db');
const { summarizeDocument } = require('./summarize-document');

let workerRunning = false;

// Pelo pipeline (legacy-summary, botão do admin) vem `progress`: retoma chunks salvos e
// devolve a tarefa ao fim da fatia de tempo, como o worker de anexos.
async function processJob(job, { progress } = {}) {
  const lockedJob = markResumoAiJobProcessing(job.id);
  if (!lockedJob || lockedJob.status !== 'processando') {
    return;
  }

  try {
    logger.info('Processando job de resumo IA', {
      jobId: lockedJob.id,
      documentoId: lockedJob.documento_id,
      force: lockedJob.force,
    });

    const result = await summarizeDocument(lockedJob.documento_id, {
      force: lockedJob.force,
      progress,
    });
    const resumoAi = getResumoAiByDocumentoHash(
      lockedJob.documento_id,
      result.texto_hash,
      result.contrato_versao
    );

    finishResumoAiJobOk(lockedJob.id, resumoAi?.id || null);

    logger.info('Job de resumo IA concluido', {
      jobId: lockedJob.id,
      documentoId: lockedJob.documento_id,
      reutilizado: result.reutilizado,
    });

    if (resumoAi) {
      try {
        const prodResult = estruturarProdutosDeResumoAi(lockedJob.documento_id, resumoAi);
        if (prodResult.produtos_salvos > 0) {
          logger.info('Produtos extraidos do resumo IA', {
            documentoId: lockedJob.documento_id,
            ...prodResult,
          });
        }
      } catch (err) {
        logger.warn('Erro ao estruturar produtos do resumo IA', {
          documentoId: lockedJob.documento_id,
          erro: err.message,
        });
      }
    }
  } catch (error) {
    if (error.code === 'PIPELINE_YIELD') {
      throw error;
    }
    finishResumoAiJobError(lockedJob.id, error.message);
    logger.error('Job de resumo IA falhou', {
      jobId: lockedJob.id,
      documentoId: lockedJob.documento_id,
      erro: error.message,
    });
    if (progress) {
      throw error;
    }
  }
}

async function runPendingResumoAiJobs() {
  if (workerRunning) {
    return;
  }

  workerRunning = true;
  try {
    const recovered = recoverStaleResumoAiJobs();
    if (recovered.recovered) {
      logger.info('Jobs de resumo IA presos foram recuperados', recovered);
    }

    // eslint-disable-next-line no-constant-condition
    while (true) {
      const job = getNextPendingResumoAiJob();
      if (!job) {
        break;
      }
      await processJob(job);
    }
  } finally {
    workerRunning = false;
  }
}

function scheduleResumoAiJobWorker() {
  const pipeline = require('../pipeline/coordinator');
  if (pipeline.enabled()) {
    pipeline.enqueueLegacy('summary');
    return;
  }
  setTimeout(() => {
    runPendingResumoAiJobs().catch(error => {
      logger.error('Worker de resumo IA falhou', { erro: error.message });
    });
  }, 0);
}

module.exports = {
  processJob,
  runPendingResumoAiJobs,
  scheduleResumoAiJobWorker,
};
