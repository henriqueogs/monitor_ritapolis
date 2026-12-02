'use strict';

/**
 * Resumo do que foi efetivamente liquidado e pago nos empenhos de um processo, pelos totais
 * oficiais do portal. Separado por mandato do EXERCÍCIO DO EMPENHO (fiscal-datas D6): os totais
 * oficiais não são a soma das linhas, então não dá para repartir pelo ano de cada pagamento.
 * Cada empenho entra uma vez; o resumo diz quantos empenhos têm execução conferida e quando a
 * conferência mais antiga foi feita. Puro.
 */

const { agruparPorMandato } = require('../utils/mandato');

const CENTAVOS = 100;
const RE_EMPENHO = /^E[OEG]\b/;

const centavos = valor => Math.round(valor * CENTAVOS) / CENTAVOS;

function resumirExecucao(empenhos, { anoAtual } = {}) {
  const lista = empenhos.filter(e => RE_EMPENHO.test(String(e.tipo || '')));
  const conferidos = lista.filter(e => typeof e.execucao?.pago === 'number');
  if (!conferidos.length) {
    return null;
  }
  const linhas = conferidos.map(e => ({
    ano: e.exercicio_orcamento,
    valor_pago: Number(e.execucao.pago) || 0,
    valor_liquidado: Number(e.execucao.liquidado) || 0,
    n_com_execucao: 1,
  }));
  const porMandato = agruparPorMandato(linhas, {
    camposSoma: ['valor_pago', 'valor_liquidado', 'n_com_execucao'],
    anoAtual,
  }).map(g => ({
    ...g,
    anos: [...new Set(g.anos)],
    valor_pago: centavos(g.valor_pago),
    valor_liquidado: centavos(g.valor_liquidado),
  }));
  const conferencias = conferidos.map(e => e.execucao.atualizado_em).filter(Boolean).sort();
  return {
    n_empenhos: lista.length,
    n_com_execucao: conferidos.length,
    conferido_em: conferencias[0] ?? null,
    por_mandato: porMandato,
  };
}

module.exports = { resumirExecucao };
