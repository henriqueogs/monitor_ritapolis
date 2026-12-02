'use strict';

const { resumirExecucao } = require('./execucao');

const emp = (ano, execucao, tipo = 'EO') => ({ exercicio_orcamento: ano, tipo, execucao });
const pago = (valor, atualizadoEm = '2026-12-02 12:00:00') => ({
  empenhado: valor,
  liquidado: valor,
  pago: valor,
  atualizado_em: atualizadoEm,
});

describe('resumirExecucao', () => {
  it('separa por mandato do exercício do empenho, sem somar 2024 com 2025', () => {
    // Arrange — Natal 2024: empenho de 2024 (mandato 2021–2024) e complemento em 2025 (2025–2028)
    const empenhos = [emp(2024, pago(373768.95)), emp(2025, pago(17065.67)), emp(2025, null)];

    // Act
    const resumo = resumirExecucao(empenhos, { anoAtual: 2026 });

    // Assert
    expect(resumo.por_mandato).toEqual([
      expect.objectContaining({
        mandato: '2025-2028',
        em_curso: true,
        anos: [2025],
        n_com_execucao: 1,
        valor_pago: 17065.67,
        valor_liquidado: 17065.67,
      }),
      expect.objectContaining({
        mandato: '2021-2024',
        em_curso: false,
        anos: [2024],
        n_com_execucao: 1,
        valor_pago: 373768.95,
      }),
    ]);
    expect(resumo).toMatchObject({ n_empenhos: 3, n_com_execucao: 2 });
  });

  it('soma dentro do mesmo mandato arredondando centavos', () => {
    const resumo = resumirExecucao([emp(2025, pago(0.1)), emp(2026, pago(0.2))], {
      anoAtual: 2026,
    });

    expect(resumo.por_mandato).toHaveLength(1);
    expect(resumo.por_mandato[0]).toMatchObject({ anos: [2025, 2026], valor_pago: 0.3 });
  });

  it('informa a conferência mais antiga (o dado mais defasado)', () => {
    const resumo = resumirExecucao([
      emp(2025, pago(1, '2026-12-02 10:00:00')),
      emp(2025, pago(1, '2026-11-20 08:00:00')),
    ]);

    expect(resumo.conferido_em).toBe('2026-11-20 08:00:00');
  });

  it('conta no total só empenhos (EO/EE/EG), não ordens de pagamento', () => {
    const resumo = resumirExecucao([emp(2025, pago(1)), emp(2025, null, 'OP - Ordem de Pagamento')]);

    expect(resumo.n_empenhos).toBe(1);
  });

  it('ignora execução sem total pago oficial (não conta como conferida)', () => {
    const semTotal = { empenhado: null, liquidado: null, pago: null };
    const resumo = resumirExecucao([emp(2025, semTotal, 'EE'), emp(2025, pago(1000))], {
      anoAtual: 2026,
    });

    expect(resumo).toMatchObject({ n_empenhos: 2, n_com_execucao: 1 });
    expect(resumo.por_mandato[0].valor_pago).toBe(1000);
  });

  it('retorna null quando nenhum empenho tem execução lida', () => {
    expect(resumirExecucao([emp(2025, null)])).toBeNull();
    expect(resumirExecucao([])).toBeNull();
  });
});
