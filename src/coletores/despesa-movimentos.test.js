'use strict';

const { parseMovimentosDespesa } = require('./despesa-movimentos');

// Trecho real da tabela SUBEMPENHOS do empenho 04350/2025 (portal, dez/2026).
const linha = ({ sub, tipo, data, emp, dLiq, vLiq, dPag, vPag }) => `<TR>
<TD class='tdBeneficiario'>02781 - CIGEDAS - CONS.INTER.GEST.DESENV.AMB.SUST.VER</TD>
<TD class='tdEmpenho'>${sub} / 2025</TD>
<TD class='tdTipo'>${tipo}</TD><TD class='tdDataEmpenho'>${data}</TD><TD style='text-align:right' class='tdValorEmpenho'>&nbsp;${emp}</TD><TD style='text-align:center' class='tdDataLiquidacao'>${dLiq}</TD><TD style='text-align:center' class='tdValorLiquidacao'>${vLiq}</TD><TD style='text-align:center' class='tdDataPagt'>${dPag}</TD><TD style='text-align:center' class='tdValorPagt'>${vPag}</TD></TD><TD style='text-align:center'></TD></TR>`;

const PAGINA = `<TABLE class='ContasPublicas Subempenhos' align='center'><TR><TH>Beneficiário</TH><TH>Empenho</TH></TR>
${linha({ sub: '04350000', tipo: 'EE', data: '11/12/2025', emp: 'R$ 221.280,17', dLiq: '-', vLiq: '-', dPag: '-', vPag: '-' })}
${linha({ sub: '04350001', tipo: 'SE', data: ' - ', emp: '-', dLiq: '11/12/2025', vLiq: 'R$ 213.549,93', dPag: '17/12/2025', vPag: 'R$ 213.549,93' })}
${linha({ sub: '04350002', tipo: 'AN', data: '31/12/2025', emp: 'R$ -7.730,24', dLiq: '-', vLiq: '-', dPag: '-', vPag: '-' })}
<TR><TH colspan='4' class='thVlrTotal titulo'>Total Orçamentária</TH><TH style='text-align:right' class='thVlrTotal vlrEmpenhado'>R$ 213.549,93</TH><TH>&nbsp;</TH><TH style='text-align:right' class='thVlrTotal vlrLiquidado'>R$ 213.549,93</TH><TH>&nbsp;</TH><TH style='text-align:right' class='thVlrTotal vlrPago'>R$ 213.549,93</TH><TH>&nbsp;</TH></TR></TABLE>`;

describe('parseMovimentosDespesa', () => {
  it('lê cada movimento com tipo, datas ISO e valores numéricos', () => {
    // Act
    const { movimentos } = parseMovimentosDespesa(PAGINA);

    // Assert
    expect(movimentos).toHaveLength(3);
    expect(movimentos[0]).toEqual({
      ordem: 1,
      subempenho: '04350000',
      tipo: 'EE',
      data_empenho: '2025-12-11',
      valor_empenhado: 221280.17,
      data_liquidacao: null,
      valor_liquidado: null,
      data_pagamento: null,
      valor_pago: null,
    });
    expect(movimentos[1]).toMatchObject({
      tipo: 'SE',
      data_empenho: null,
      valor_empenhado: null,
      data_liquidacao: '2025-12-11',
      valor_liquidado: 213549.93,
      data_pagamento: '2025-12-17',
      valor_pago: 213549.93,
    });
    expect(movimentos[2]).toMatchObject({ tipo: 'AN', valor_empenhado: -7730.24 });
  });

  it('lê os totais oficiais da linha "Total Orçamentária"', () => {
    expect(parseMovimentosDespesa(PAGINA).totais).toEqual({
      empenhado: 213549.93,
      liquidado: 213549.93,
      pago: 213549.93,
    });
  });

  it('devolve vazio quando a página não tem a tabela de subempenhos', () => {
    expect(parseMovimentosDespesa('<html>sem tabela</html>')).toEqual({
      movimentos: [],
      totais: null,
    });
    expect(parseMovimentosDespesa(null)).toEqual({ movimentos: [], totais: null });
  });
});
