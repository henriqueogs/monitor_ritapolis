'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const mockConn = new DatabaseSync(':memory:');
mockConn.exec(fs.readFileSync(path.resolve(__dirname, 'schema.sql'), 'utf8'));
jest.mock('./connection', () => ({ db: mockConn }));

const repo = require('./despesa-movimentos-repo');

let seq = 0;
function seedDespesa({ tipo = 'EE', ano = 2025, documentoId = null } = {}) {
  seq += 1;
  const empenho = `${String(seq).padStart(5, '0')}-000`;
  const r = mockConn
    .prepare(
      `INSERT INTO transparencia_despesas
         (exercicio_orcamento, empenho, tipo, data_empenho, credor_cnpj, valor, hash_despesa, documento_id)
       VALUES (?, ?, ?, ?, '18773785000109', 1000, ?, ?)`
    )
    .run(ano, empenho, tipo, `${ano}-12-11`, `h-${seq}`, documentoId);
  return { id: Number(r.lastInsertRowid), empenho, ano };
}

const MOVIMENTOS = [
  {
    ordem: 1,
    subempenho: '04350000',
    tipo: 'EE',
    data_empenho: '2025-12-11',
    valor_empenhado: 1000,
  },
  {
    ordem: 2,
    subempenho: '04350001',
    tipo: 'SE',
    data_liquidacao: '2025-12-11',
    valor_liquidado: 900,
    data_pagamento: '2025-12-17',
    valor_pago: 900,
  },
  {
    ordem: 3,
    subempenho: '04350002',
    tipo: 'AN',
    data_empenho: '2025-12-31',
    valor_empenhado: -100,
  },
];
const TOTAIS = { empenhado: 1000, liquidado: 900, pago: 900 };

describe('despesa-movimentos-repo', () => {
  describe('substituirMovimentos', () => {
    it('grava movimentos e totais oficiais com as datas mais recentes', () => {
      // Arrange
      const d = seedDespesa();

      // Act
      const n = repo.substituirMovimentos(d.ano, d.empenho, {
        movimentos: MOVIMENTOS,
        totais: TOTAIS,
      });

      // Assert
      expect(n).toBe(3);
      expect(repo.listarMovimentos(d.id).map(m => m.tipo)).toEqual(['EE', 'SE', 'AN']);
      expect(repo.getExecucao(d.id)).toMatchObject({
        valor_empenhado: 1000,
        valor_liquidado: 900,
        valor_pago: 900,
        ultima_liquidacao: '2025-12-11',
        ultimo_pagamento: '2025-12-17',
      });
    });

    it('substitui por inteiro ao ler de novo, sem duplicar', () => {
      const d = seedDespesa();
      repo.substituirMovimentos(d.ano, d.empenho, { movimentos: MOVIMENTOS, totais: TOTAIS });

      repo.substituirMovimentos(d.ano, d.empenho, {
        movimentos: MOVIMENTOS.slice(0, 1),
        totais: { empenhado: 1000, liquidado: 0, pago: 0 },
      });

      expect(repo.listarMovimentos(d.id)).toHaveLength(1);
      expect(repo.getExecucao(d.id)).toMatchObject({ valor_pago: 0, ultimo_pagamento: null });
    });

    it('sem a linha oficial de totais grava só os movimentos e apaga execução antiga', () => {
      // Arrange — leitura anterior com totais; nova leitura sem "Total Orçamentária"
      const d = seedDespesa();
      repo.substituirMovimentos(d.ano, d.empenho, { movimentos: MOVIMENTOS, totais: TOTAIS });

      // Act
      repo.substituirMovimentos(d.ano, d.empenho, { movimentos: MOVIMENTOS, totais: null });

      // Assert
      expect(repo.listarMovimentos(d.id)).toHaveLength(3);
      expect(repo.getExecucao(d.id)).toBeNull();
    });

    it('não grava nada quando o empenho não existe ou não há movimentos', () => {
      expect(
        repo.substituirMovimentos(2025, '99999-000', { movimentos: MOVIMENTOS, totais: TOTAIS })
      ).toBe(0);
      const d = seedDespesa();
      expect(repo.substituirMovimentos(d.ano, d.empenho, { movimentos: [], totais: null })).toBe(0);
      expect(repo.getExecucao(d.id)).toBeNull();
    });
  });

  describe('listarParaAtualizar', () => {
    it('lista todos os tipos de empenho do exercício pedido', () => {
      const ano = 2031;
      const eo = seedDespesa({ tipo: 'EO', ano });
      const eg = seedDespesa({ tipo: 'EG', ano });
      seedDespesa({ tipo: 'EE', ano: 2030 });

      const alvos = repo.listarParaAtualizar({ ano });

      expect(alvos.map(a => a.empenho).sort()).toEqual([eo.empenho, eg.empenho].sort());
    });

    it('filtra por CNPJ do credor quando pedido', () => {
      const ano = 2032;
      const d = seedDespesa({ ano });
      mockConn
        .prepare("UPDATE transparencia_despesas SET credor_cnpj = '11111111000111' WHERE id = ?")
        .run(d.id);
      seedDespesa({ ano });

      expect(repo.listarParaAtualizar({ ano, cnpj: '11.111.111/0001-11' }).map(a => a.id)).toEqual([
        d.id,
      ]);
    });
  });

  describe('getExecucaoPorDespesas', () => {
    it('devolve a execução indexada por despesa_id, só das que têm', () => {
      const com = seedDespesa();
      const sem = seedDespesa();
      repo.substituirMovimentos(com.ano, com.empenho, { movimentos: MOVIMENTOS, totais: TOTAIS });

      const mapa = repo.getExecucaoPorDespesas([com.id, sem.id]);

      expect(mapa.get(com.id)).toMatchObject({ valor_pago: 900 });
      expect(mapa.has(sem.id)).toBe(false);
      expect(repo.getExecucaoPorDespesas([]).size).toBe(0);
    });
  });
});
