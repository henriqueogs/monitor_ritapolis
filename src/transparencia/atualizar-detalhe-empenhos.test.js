'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const mockConn = new DatabaseSync(':memory:');
mockConn.exec(fs.readFileSync(path.resolve(__dirname, '../db/schema.sql'), 'utf8'));
jest.mock('../db/connection', () => ({ db: mockConn }));

const movimentosRepo = require('../db/despesa-movimentos-repo');
const { atualizarDetalheEmpenhos } = require('./atualizar-detalhe-empenhos');

// Cabeçalho + tabela SUBEMPENHOS no formato real do portal (empenho estimativo pago em parte).
const paginaDe = empenho => `
<TR><TD><b>Licitação:</b> 00011125 / 0</TD><TD><b>Modalidade:</b> Adesão a Registro de Preços - 00272025</TD></TR>
<TR><TD><b>Número:</b>&nbsp;<B>${empenho}</B></TD></TR>
<TABLE class='ContasPublicas Subempenhos'><TR>
<TD class='tdBeneficiario'>X</TD><TD class='tdEmpenho'>${empenho.replace('-', '')} / 2025</TD>
<TD class='tdTipo'>EE</TD><TD class='tdDataEmpenho'>11/12/2025</TD><TD class='tdValorEmpenho'>&nbsp;R$ 1.000,00</TD><TD class='tdDataLiquidacao'>-</TD><TD class='tdValorLiquidacao'>-</TD><TD class='tdDataPagt'>-</TD><TD class='tdValorPagt'>-</TD></TR><TR>
<TD class='tdBeneficiario'>X</TD><TD class='tdEmpenho'>${empenho.replace('-000', '001')} / 2025</TD>
<TD class='tdTipo'>SE</TD><TD class='tdDataEmpenho'> - </TD><TD class='tdValorEmpenho'>&nbsp;-</TD><TD class='tdDataLiquidacao'>11/12/2025</TD><TD class='tdValorLiquidacao'>R$ 900,00</TD><TD class='tdDataPagt'>17/12/2025</TD><TD class='tdValorPagt'>R$ 900,00</TD></TR>
<TR><TH class='thVlrTotal vlrEmpenhado'>R$ 1.000,00</TH><TH class='thVlrTotal vlrLiquidado'>R$ 900,00</TH><TH class='thVlrTotal vlrPago'>R$ 900,00</TH></TR></TABLE>`;

let seq = 0;
function seed({ tipo = 'EE', ano = 2025, modalidade = null } = {}) {
  seq += 1;
  const empenho = `${String(seq).padStart(5, '0')}-000`;
  const r = mockConn
    .prepare(
      `INSERT INTO transparencia_despesas
         (exercicio_orcamento, empenho, tipo, data_empenho, credor_cnpj, valor, modalidade, hash_despesa)
       VALUES (?, ?, ?, ?, '18773785000109', 1000, ?, ?)`
    )
    .run(ano, empenho, tipo, `${ano}-12-11`, modalidade, `h-${seq}`);
  return { id: Number(r.lastInsertRowid), empenho };
}

const modalidadeDe = id =>
  mockConn.prepare('SELECT modalidade FROM transparencia_despesas WHERE id = ?').get(id).modalidade;

const executar = (buscarHtml, extra = {}) =>
  atualizarDetalheEmpenhos({ buscarHtml, ano: 2025, delayMs: 0, apply: true, ...extra });

describe('atualizarDetalheEmpenhos', () => {
  beforeEach(() => {
    mockConn.exec('DELETE FROM transparencia_despesas');
    seq = 0;
  });

  it('grava movimentos, totais e a modalidade que faltava num empenho estimativo', async () => {
    // Arrange
    const d = seed();

    // Act
    const r = await executar(async a => paginaDe(a.empenho));

    // Assert
    expect(r).toMatchObject({ lidos: 1, comMovimentos: 1, modalidadesNovas: 1, falhas: 0 });
    expect(movimentosRepo.listarMovimentos(d.id).map(m => m.tipo)).toEqual(['EE', 'SE']);
    expect(movimentosRepo.getExecucao(d.id)).toMatchObject({ valor_pago: 900 });
    expect(modalidadeDe(d.id)).toBe('Adesão a Registro de Preços - 00272025');
  });

  it('não sobrescreve modalidade já preenchida', async () => {
    const d = seed({ modalidade: 'Dispensa - 00382026' });

    const r = await executar(async a => paginaDe(a.empenho));

    expect(r.modalidadesNovas).toBe(0);
    expect(modalidadeDe(d.id)).toBe('Dispensa - 00382026');
  });

  it('dry-run lê e conta, mas não grava', async () => {
    const d = seed();

    const r = await executar(async a => paginaDe(a.empenho), { apply: false });

    expect(r).toMatchObject({ lidos: 1, comMovimentos: 1, apply: false });
    expect(movimentosRepo.getExecucao(d.id)).toBeNull();
    expect(modalidadeDe(d.id)).toBeNull();
  });

  it('página de outro empenho não grava; falha de rede conta e segue', async () => {
    seed();
    seed();
    let chamada = 0;
    const r = await executar(async () => {
      chamada += 1;
      if (chamada === 1) {
        return paginaDe('77777-000');
      }
      throw new Error('HTTP 503');
    });

    expect(r).toMatchObject({ lidos: 2, semDado: 1, falhas: 1, comMovimentos: 0 });
  });
});
