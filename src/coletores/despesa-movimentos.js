'use strict';

/**
 * Movimentos do empenho na tabela SUBEMPENHOS da página de detalhe da despesa
 * (/Relatorios/Detalhamento_Despesa.php): o empenho original (EO/EE/EG), subempenhos com
 * liquidação e pagamento (SE), anulações (AN) e demais lançamentos, mais a linha oficial
 * "Total Orçamentária". É a única fonte de pagamento dos empenhos estimativos/globais. Puro.
 */

const RE_LINHA = /<TR>\s*<TD class='tdBeneficiario'>[\s\S]*?<\/TR>/gi;
const RE_TOTAL = /class='thVlrTotal vlr(Empenhado|Liquidado|Pago)'>([^<]*)</gi;

const texto = valor => {
  const t = String(valor ?? '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t && t !== '-' ? t : null;
};

const dinheiro = valor => {
  const t = texto(valor);
  if (!t) {
    return null;
  }
  const n = Number(
    t
      .replace(/R\$\s*/, '')
      .replace(/\./g, '')
      .replace(',', '.')
  );
  return Number.isFinite(n) ? n : null;
};

const dataIso = valor => {
  const m = String(valor ?? '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};

const celula = (linha, classe) => {
  const m = linha.match(new RegExp(`class='${classe}'>([^<]*)<`, 'i'));
  return m ? m[1] : null;
};

function lerMovimento(linha, indice) {
  return {
    ordem: indice + 1,
    subempenho: texto(celula(linha, 'tdEmpenho'))?.split(' / ')[0] ?? null,
    tipo: texto(celula(linha, 'tdTipo')),
    data_empenho: dataIso(celula(linha, 'tdDataEmpenho')),
    valor_empenhado: dinheiro(celula(linha, 'tdValorEmpenho')),
    data_liquidacao: dataIso(celula(linha, 'tdDataLiquidacao')),
    valor_liquidado: dinheiro(celula(linha, 'tdValorLiquidacao')),
    data_pagamento: dataIso(celula(linha, 'tdDataPagt')),
    valor_pago: dinheiro(celula(linha, 'tdValorPagt')),
  };
}

function lerTotais(pagina) {
  const totais = {};
  for (const m of pagina.matchAll(RE_TOTAL)) {
    totais[m[1].toLowerCase()] = dinheiro(m[2]);
  }
  return 'empenhado' in totais ? totais : null;
}

function parseMovimentosDespesa(html) {
  const pagina = String(html ?? '');
  const movimentos = [...pagina.matchAll(RE_LINHA)].map((m, i) => lerMovimento(m[0], i));
  return { movimentos, totais: movimentos.length ? lerTotais(pagina) : null };
}

module.exports = { parseMovimentosDespesa };
