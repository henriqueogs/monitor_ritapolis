'use strict';

/**
 * Service do dossiê de empenho — compõe a despesa com classificação cidadã,
 * deep-link do portal, status de pagamento e empenhos relacionados.
 */

const {
  getDespesaById,
  getResumoRelacionados,
  getResumoCategoriaAno,
} = require('../db/transparencia-agregados-repo');
const { credorTemPerfil } = require('../db/credores-repo');
const { getExecucao, listarMovimentos } = require('../db/despesa-movimentos-repo');
const { classificarCategoria, slugParaPrefixos } = require('./categorias');
const { buildPortalDespesaLink } = require('./portal-links');

const STATUS_PAGAMENTO = {
  PAGO: 'pago',
  PAGO_PARCIAL: 'pago_parcial',
  LIQUIDADO_NAO_PAGO: 'liquidado_nao_pago',
  EMPENHADO: 'empenhado',
};

// Totais oficiais lidos do detalhe no portal (única fonte de pagamento de estimativos/globais).
function execucaoDoEmpenho(id) {
  const totais = getExecucao(id);
  if (!totais) {return null;}
  return {
    empenhado: totais.valor_empenhado,
    liquidado: totais.valor_liquidado,
    pago: totais.valor_pago,
    ultima_liquidacao: totais.ultima_liquidacao,
    ultimo_pagamento: totais.ultimo_pagamento,
    atualizado_em: totais.atualizado_em,
    movimentos: listarMovimentos(id),
  };
}

function statusPagamento(despesa, execucao) {
  // Só os totais oficiais decidem; execução sem total pago cai nas datas do CSV.
  if (typeof execucao?.pago === 'number') {
    if (execucao.pago > 0) {
      return typeof execucao.empenhado === 'number' && execucao.pago < execucao.empenhado
        ? STATUS_PAGAMENTO.PAGO_PARCIAL
        : STATUS_PAGAMENTO.PAGO;
    }
    if (execucao.liquidado > 0) {return STATUS_PAGAMENTO.LIQUIDADO_NAO_PAGO;}
    return STATUS_PAGAMENTO.EMPENHADO;
  }
  if (despesa.data_pagamento) {return STATUS_PAGAMENTO.PAGO;}
  if (despesa.data_liquidacao) {return STATUS_PAGAMENTO.LIQUIDADO_NAO_PAGO;}
  return STATUS_PAGAMENTO.EMPENHADO;
}

function getEmpenhoDossie(id) {
  const despesa = getDespesaById(id);
  if (!despesa) {return null;}

  const categoria = classificarCategoria(despesa.categoria_economica);
  const exercicio = despesa.exercicio_orcamento;
  const { documento_titulo, documento_numero, ...colunas } = despesa;
  const chaveCredor = despesa.credor_chave || despesa.credor_cnpj;
  const execucao = execucaoDoEmpenho(despesa.id);

  const mesmoCredor = despesa.credor_cnpj
    ? {
        exercicio,
        ...getResumoRelacionados({
          credorCnpj: despesa.credor_cnpj,
          exercicio,
          exceptId: despesa.id,
        }),
      }
    : null;

  const prefixos = slugParaPrefixos(categoria.slug);
  const mesmaCategoria = prefixos
    ? {
        exercicio,
        slug: categoria.slug,
        ...getResumoCategoriaAno({ prefixos, exercicio, exceptId: despesa.id }),
      }
    : null;

  return {
    empenho: {
      ...colunas,
      categoria_cidada: categoria,
      status_pagamento: statusPagamento(despesa, execucao),
      // Credor só com ordens de pagamento não tem perfil: a tela não linka.
      credor_tem_perfil: chaveCredor ? credorTemPerfil(chaveCredor) : false,
      portal: buildPortalDespesaLink({
        empenho: despesa.empenho,
        exercicio,
        tipo: despesa.tipo,
      }),
    },
    execucao,
    documento: despesa.documento_id
      ? { id: despesa.documento_id, titulo: documento_titulo, numero: documento_numero }
      : null,
    relacionados: {
      mesmo_credor_ano: mesmoCredor,
      mesma_categoria_ano: mesmaCategoria,
    },
  };
}

module.exports = { getEmpenhoDossie, STATUS_PAGAMENTO };
