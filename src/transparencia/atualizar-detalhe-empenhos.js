'use strict';

/**
 * Relê a página pública de detalhe de TODOS os empenhos (EO, EE, EG) de um exercício e grava
 * o que a coleta diária não refaz: movimentos e totais oficiais (anulações, liquidações e
 * pagamentos chegam depois do empenho), itens da nota e licitação/modalidade onde faltam — esta
 * última é o que liga o empenho ao processo/contrato pelo crosswalk. Uma leitura por empenho;
 * falha num empenho não interrompe os demais. Dry-run por padrão.
 */

const logger = require('../logger');
const { parseDetalhamentoDespesa } = require('../coletores/portal-transparencia-thread');
const movimentosRepo = require('../db/despesa-movimentos-repo');
const detalheRepo = require('../db/backfill-detalhe-repo');
const { substituirItens } = require('../db/despesa-itens-repo');

const ESPERA_PADRAO_MS = 700;

const esperar = ms => new Promise(resolve => setTimeout(resolve, ms));

function gravarDetalhe(alvo, detalhe, total) {
  movimentosRepo.substituirMovimentos(alvo.exercicio_orcamento, alvo.empenho, detalhe.execucao);
  if (detalhe.itens?.length) {
    substituirItens(alvo.exercicio_orcamento, alvo.empenho, detalhe.itens);
  }
  const temModalidade = detalhe.licitacao || detalhe.modalidade;
  if (
    temModalidade &&
    detalheRepo.gravarLicitacaoModalidade(alvo.id, detalhe.licitacao, detalhe.modalidade)
  ) {
    total.modalidadesNovas += 1;
  }
}

async function atualizarDetalheEmpenhos({
  buscarHtml,
  ano,
  cnpj = null,
  limite,
  apply = false,
  delayMs = ESPERA_PADRAO_MS,
  aoProgredir = () => {},
}) {
  const alvos = movimentosRepo.listarParaAtualizar({ ano, cnpj, ...(limite ? { limite } : {}) });
  const total = { lidos: 0, comMovimentos: 0, modalidadesNovas: 0, semDado: 0, falhas: 0, apply };
  for (const alvo of alvos) {
    total.lidos += 1;
    try {
      const detalhe = parseDetalhamentoDespesa(await buscarHtml(alvo));
      if (!detalhe || detalhe.empenho !== alvo.empenho || !detalhe.execucao.movimentos.length) {
        total.semDado += 1;
      } else {
        total.comMovimentos += 1;
        if (apply) {
          gravarDetalhe(alvo, detalhe, total);
        }
      }
    } catch (erro) {
      total.falhas += 1;
      logger.warn('atualizarDetalheEmpenhos: falha ao ler empenho', {
        empenho: alvo.empenho,
        exercicio: alvo.exercicio_orcamento,
        erro: erro.message,
      });
    }
    aoProgredir(total);
    if (delayMs) {
      await esperar(delayMs);
    }
  }
  return total;
}

module.exports = { atualizarDetalheEmpenhos };
