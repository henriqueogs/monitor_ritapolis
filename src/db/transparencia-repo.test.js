'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function criarBancoMemoria() {
  const conn = new DatabaseSync(':memory:');
  conn.exec(fs.readFileSync(path.resolve(__dirname, 'schema.sql'), 'utf8'));
  return conn;
}

const mockConn = criarBancoMemoria();
jest.mock('./index', () => ({ db: mockConn }));

const repo = require('./transparencia-repo');
const agregadosRepo = require('./transparencia-agregados-repo');
const { buildCredorChave } = require('../transparencia/credor-chave');

let seq = 0;
function seedDespesa({
  exercicio = 2026,
  empenho,
  tipo = 'EO - Empenho Ordinário',
  data = '2026-06-01',
  credorCnpj = '01991246000135',
  credorNome = 'APAE',
  valor = 100,
  funcao = '10 - SAÚDE',
  unidade = '02.008.001 - FUNDO MUNICIPAL DE SAÚDE',
  programa = '0402 - ATIVIDADE ADMINISTRATIVA',
  categoriaEconomica = '3.3.50.43.00 - SUBVENÇÕES SOCIAIS',
  fonteRecurso = '1.621.000 - SUS ESTADUAL',
  historico = null,
  modalidade = null,
  licitacaoRef = null,
  credorCargo = null,
  documentoId = null,
} = {}) {
  seq += 1;
  mockConn
    .prepare(
      `INSERT INTO transparencia_despesas
         (exercicio_orcamento, empenho, tipo, data_empenho, credor_cnpj, credor_nome,
          credor_chave, valor, funcao, unidade, programa, categoria_economica,
          fonte_recurso, historico, modalidade, licitacao_ref, credor_cargo,
          documento_id, hash_despesa)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      exercicio,
      empenho || `0000${seq}-000`.slice(-9),
      tipo,
      data,
      credorCnpj,
      credorNome,
      buildCredorChave({ cnpj: credorCnpj, nome: credorNome }),
      valor,
      funcao,
      unidade,
      programa,
      categoriaEconomica,
      fonteRecurso,
      historico,
      modalidade,
      licitacaoRef,
      credorCargo,
      documentoId,
      `hash-${exercicio}-${seq}`
    );
}

describe('transparencia-repo', () => {
  beforeEach(() => {
    mockConn.exec(
      'DELETE FROM transparencia_despesas_classificacoes; DELETE FROM transparencia_despesas; DELETE FROM transparencia_receitas; DELETE FROM transparencia_coletas_log; DELETE FROM documentos;'
    );
    seq = 0;
  });

  describe('getDespesas', () => {
    it('retorna campos ricos de classificação orçamentária', () => {
      seedDespesa({});
      const { dados } = repo.getDespesas({});
      expect(dados).toHaveLength(1);
      const d = dados[0];
      expect(d.funcao).toBe('10 - SAÚDE');
      expect(d.unidade).toBe('02.008.001 - FUNDO MUNICIPAL DE SAÚDE');
      expect(d.programa).toBe('0402 - ATIVIDADE ADMINISTRATIVA');
      expect(d.categoria_economica).toBe('3.3.50.43.00 - SUBVENÇÕES SOCIAIS');
      expect(d.fonte_recurso).toBe('1.621.000 - SUS ESTADUAL');
      expect(d.data_liquidacao).toBeDefined();
      expect(d.data_pagamento).toBeDefined();
    });

    it('marca credor_tem_perfil por linha (credor só com OP não tem página)', () => {
      seedDespesa({ credorCnpj: '11111111000191', credorNome: 'SO OP', tipo: 'OP - Ordem de Pagamento' });
      seedDespesa({ credorCnpj: '22222222000191', credorNome: 'COM EO' });
      seedDespesa({ credorCnpj: '22222222000191', credorNome: 'COM EO', tipo: 'OP - Ordem de Pagamento' });

      const { dados } = repo.getDespesas({});

      const porChave = (chave) => dados.filter((d) => d.credor_chave === chave).map((d) => d.credor_tem_perfil);
      expect(porChave('11111111000191')).toEqual([false]);
      expect(porChave('22222222000191')).toEqual([true, true]);
    });

    it('oculta vinculo legado quando o documento nao corresponde a modalidade', () => {
      mockConn.prepare(`
        INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
        VALUES (77, 'site_prefeitura', 'edital', '1/2026', 2026, 'Processo 0099/2026 - Pregao 099/2026', 'https://example.invalid')
      `).run();
      seedDespesa({ modalidade: 'Dispensa - 00012026', documentoId: 77 });

      const { dados } = repo.getDespesas({});
      expect(dados[0].documento_id).toBeNull();
      expect(dados[0].documento_titulo).toBeNull();
    });

    it('filtra por prefixos de categoria econômica', () => {
      seedDespesa({ categoriaEconomica: '3.3.90.14.00 - DIÁRIAS' });
      seedDespesa({ categoriaEconomica: '4.4.90.51.00 - OBRAS' });

      const soDiarias = repo.getDespesas({ categoriaPrefixos: ['3.3.90.14'] });
      expect(soDiarias.total).toBe(1);
      expect(soDiarias.dados[0].categoria_economica).toContain('DIÁRIAS');
    });

    it('limita o tamanho máximo da página', () => {
      seedDespesa({});
      const r = repo.getDespesas({ limite: 5000 });
      expect(r.limite).toBeLessThanOrEqual(100);
    });

    it('filtra por credor_cnpj e exercicio, com paginação', () => {
      seedDespesa({ credorCnpj: '01991246000135', exercicio: 2026 });
      seedDespesa({ credorCnpj: '01991246000135', exercicio: 2025, data: '2025-03-01' });
      seedDespesa({ credorCnpj: '99999999999999', exercicio: 2026 });

      const soCredor = repo.getDespesas({ credor_cnpj: '01991246000135' });
      expect(soCredor.total).toBe(2);

      const credorAno = repo.getDespesas({ credor_cnpj: '01991246000135', exercicio: 2025 });
      expect(credorAno.total).toBe(1);
      expect(credorAno.dados[0].exercicio_orcamento).toBe(2025);

      const pag = repo.getDespesas({ credor_cnpj: '01991246000135', limite: 1, pagina: 2 });
      expect(pag.total).toBe(2);
      expect(pag.dados).toHaveLength(1);
    });

    it('filtra por finalidade e devolve evidencias auditaveis', () => {
      seedDespesa({
        credorCnpj: null,
        credorNome: 'JOAO DA SILVA',
        credorCargo: 'MOTORISTA',
        categoriaEconomica: '3.3.90.14.00 - DIARIAS',
        historico: 'DIARIA DE VIAGEM PARA SERVIDOR',
      });
      mockConn.prepare(`
        INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
        VALUES (77, 'prefeitura', 'edital', '1/2026', 2026, 'Pregao Presencial 1/2026', 'https://example.invalid/pregao')
      `).run();
      seedDespesa({
        credorCnpj: '12345678000190',
        credorNome: 'EMPRESA X LTDA',
        categoriaEconomica: '3.3.90.39.00 - OUTROS SERVICOS PJ',
        modalidade: 'Pregao Presencial 1/2026',
        documentoId: 77,
      });

      repo.backfillClassificacoesDespesas({ force: true });

      const diaria = repo.getDespesas({ finalidade: 'diaria_servidor' });
      expect(diaria.total).toBe(1);
      expect(diaria.dados[0].finalidade).toMatchObject({
        classe: 'diaria_servidor',
        subclasse: 'diarias',
      });
      expect(diaria.dados[0].finalidade.marcadores).toContain('cargo_credor');
      expect(diaria.dados[0].finalidade.evidencias.some((ev) => ev.campo === 'credor_cargo')).toBe(true);

      const licitacao = repo.getDespesas({ finalidade: 'licitacao' });
      expect(licitacao.total).toBe(1);
      expect(licitacao.dados[0].finalidade.classe).toBe('licitacao');
      expect(licitacao.dados[0].finalidade.marcadores).toContain('documento_vinculado');
    });
  });

  describe('getPainelResumo', () => {
    beforeEach(() => {
      seedDespesa({ exercicio: 2025, data: '2025-02-01', valor: 10, credorCnpj: '11111111111111', credorNome: 'A' });
      seedDespesa({ exercicio: 2025, data: '2025-03-01', valor: 20, credorCnpj: '22222222222222', credorNome: 'B' });
      seedDespesa({ exercicio: 2026, data: '2026-01-01', valor: 40, credorCnpj: '11111111111111', credorNome: 'A' });
      seedDespesa({
        exercicio: 2026,
        data: '2026-02-01',
        valor: 80,
        credorCnpj: '22222222222222',
        credorNome: 'B',
        tipo: 'OP - Ordem de Pagamento',
      });
    });

    it('sem filtro mantém comportamento atual (agregado completo)', () => {
      const painel = repo.getPainelResumo();
      expect(painel.total.n_empenhos).toBe(3);
      expect(painel.total.valor_total).toBe(70); // EO 10+20+40; OP 80 fora
      expect(painel.porAno).toHaveLength(2);
      expect(painel.topCredores).toHaveLength(2);
      expect(painel.ultimosEmpenhos).toHaveLength(4);
    });

    it('com exercicio escopa total, topCredores, ultimosEmpenhos e tiposEmpenho', () => {
      const painel = repo.getPainelResumo({ exercicio: 2026 });

      expect(painel.total.n_empenhos).toBe(1);
      expect(painel.total.valor_total).toBe(40);

      expect(painel.topCredores).toHaveLength(1); // credor B só tem OP em 2026
      expect(painel.topCredores[0].valor_total).toBe(40);

      expect(painel.ultimosEmpenhos).toHaveLength(2);
      expect(painel.ultimosEmpenhos.every((e) => e.exercicio_orcamento === 2026)).toBe(true);

      const tipos = painel.tiposEmpenho.map((t) => t.tipo).sort();
      expect(tipos).toEqual(['EO - Empenho Ordinário', 'OP - Ordem de Pagamento']);
      expect(painel.tiposEmpenho.find((t) => t.tipo.startsWith('OP')).n).toBe(1);
    });

    it('com exercicio mantém porAno completo (alimenta o seletor de período)', () => {
      const painel = repo.getPainelResumo({ exercicio: 2026 });
      expect(painel.porAno).toHaveLength(2);
      expect(painel.porAno.map((r) => r.exercicio).sort()).toEqual([2025, 2026]);
    });

    it('porAno: valor_total e valor_empenhado excluem OP (pagamento não é novo gasto)', () => {
      // OP paga empenho (caixa) — não é nova despesa empenhada (competência);
      // misturar os dois infla o numerador da % de execução da LOA.
      const painel = repo.getPainelResumo();
      const ano2026 = painel.porAno.find((r) => r.exercicio === 2026);
      expect(ano2026.valor_total).toBe(40); // só EO
      expect(ano2026.valor_empenhado).toBe(40); // EO + EE + EG (base da % de execução)
    });

    it('valor_receita_previsto soma apenas categorias nível-1 (sem dupla contagem)', () => {
      const insReceita = mockConn.prepare(
        'INSERT INTO transparencia_receitas (exercicio, codigo_receita, nome_receita, valor_previsto) VALUES (?, ?, ?, ?)'
      );
      insReceita.run(2026, '1.0.0.0.00.0.0', 'RECEITAS CORRENTES', 1000);
      insReceita.run(2026, '1.1.0.0.00.0.0', 'IMPOSTOS', 600); // filho — não pode somar
      insReceita.run(2026, '2.0.0.0.00.0.0', 'RECEITAS DE CAPITAL', 200);

      const painel = repo.getPainelResumo();
      const ano2026 = painel.porAno.find((r) => r.exercicio === 2026);
      expect(ano2026.valor_receita_previsto).toBe(1200);
    });

    it('aceita lista de exercicios (escopo por mandato)', () => {
      seedDespesa({ exercicio: 2023, data: '2023-05-01', valor: 5, credorCnpj: '11111111111111', credorNome: 'A' });
      const painel = repo.getPainelResumo({ exercicios: [2025, 2026] });

      expect(painel.total.n_empenhos).toBe(3); // EO; a OP de 80 não conta
      expect(painel.total.valor_total).toBe(70);
      expect(painel.ultimosEmpenhos.every((e) => [2025, 2026].includes(e.exercicio_orcamento))).toBe(true);
      expect(painel.porAno).toHaveLength(3);
    });
  });

  describe('crosswalkDespesasDocumentos', () => {
    it('corrige vínculo legado quando o processo correto usa a grafia oficial Inexibilidade', () => {
      mockConn.prepare(`
        INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
        VALUES (?, 'site_prefeitura', 'edital', ?, ?, ?, 'https://example.invalid')
      `).run(7, '0027/2026', 2026, 'Processo 0027/2026 - Adesão nº 007/2026 - Rede elétrica');
      mockConn.prepare(`
        INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
        VALUES (?, 'site_prefeitura', 'edital', ?, ?, ?, 'https://example.invalid')
      `).run(674, '0041/2026', 2026, 'Processo 0041/2026 - Inexibilidade n° 007/2026 - Passagens');
      seedDespesa({
        exercicio: 2026,
        modalidade: 'Inexigibilidade - 00072026',
        documentoId: 7,
        credorNome: 'VIAÇÃO SÃO VICENTE LTDA',
        credorCnpj: '24009094000128',
      });

      expect(repo.crosswalkDespesasDocumentos()).toBe(1);
      expect(mockConn.prepare('SELECT documento_id FROM transparencia_despesas').get().documento_id).toBe(674);
    });

    it('com número de processo no empenho, liga ao processo e não à adesão homônima', () => {
      // Caso real (Natal 2025): a modalidade do portal traz o número da ata do consórcio
      // (Pregão 27/2025), que coincide com a Adesão 027/2025 de outro processo da Prefeitura.
      const doc = (id, titulo) =>
        mockConn.prepare(`
          INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
          VALUES (?, 'site_prefeitura', 'edital', ?, 2025, ?, 'https://example.invalid')
        `).run(id, titulo.slice(9, 18), titulo);
      doc(30, 'Processo 0118/2025 - Adesão nº 027/2025 - Aquisição de Van');
      doc(32, 'Processo 0111/2025 - Adesão nº 023/2025 - Iluminação de Natal');
      seedDespesa({
        exercicio: 2025,
        modalidade: 'Adesão a Registro de Preços - 00272025',
        licitacaoRef: '00011125 / 0',
      });

      repo.crosswalkDespesasDocumentos();

      expect(mockConn.prepare('SELECT documento_id FROM transparencia_despesas').get().documento_id).toBe(32);
    });

    it('com número de processo sem documento correspondente, não cai na modalidade', () => {
      mockConn.prepare(`
        INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
        VALUES (30, 'site_prefeitura', 'edital', '0118/2025', 2025,
                'Processo 0118/2025 - Adesão nº 027/2025 - Aquisição de Van', 'https://example.invalid')
      `).run();
      seedDespesa({
        exercicio: 2025,
        modalidade: 'Adesão a Registro de Preços - 00272025',
        licitacaoRef: '00011125 / 0',
        documentoId: 30,
      });

      repo.crosswalkDespesasDocumentos();

      expect(mockConn.prepare('SELECT documento_id FROM transparencia_despesas').get().documento_id).toBeNull();
    });

    it('remove vínculo legado quando nenhum documento tem a modalidade exata do empenho', () => {
      mockConn.prepare(`
        INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
        VALUES (?, 'site_prefeitura', 'edital', ?, ?, ?, 'https://example.invalid')
      `).run(25, '0099/2022', 2022, 'Processo 0099/2022 - Pregão 025/2022 - Combustível');
      seedDespesa({
        exercicio: 2022,
        modalidade: 'Adesão - 00022022',
        documentoId: 25,
      });

      expect(repo.crosswalkDespesasDocumentos()).toBe(1);
      expect(mockConn.prepare('SELECT documento_id FROM transparencia_despesas').get().documento_id).toBeNull();
    });

    it('loga colisão e mantém o documento de menor id quando dois documentos têm a mesma modalidade', () => {
      const logger = require('../logger');
      const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});

      mockConn.prepare(`
        INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
        VALUES (?, 'site_prefeitura', 'edital', ?, ?, ?, 'https://example.invalid')
      `).run(173, '0083/2023', 2023, 'Processo 0083/2023 - Pregão 032/2023 - Material médico-hospitalar');
      mockConn.prepare(`
        INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
        VALUES (?, 'site_prefeitura', 'edital', ?, ?, ?, 'https://example.invalid')
      `).run(176, '0069/2023', 2023, 'Processo 0069/2023 - Pregão 032/2023 - Concessão de uso');
      seedDespesa({ exercicio: 2023, modalidade: 'Pregão - 00322023' });

      repo.crosswalkDespesasDocumentos();

      expect(mockConn.prepare('SELECT documento_id FROM transparencia_despesas').get().documento_id).toBe(173);
      expect(warnSpy).toHaveBeenCalledWith(
        'crosswalk: colisao de modalidade entre documentos',
        expect.objectContaining({ chave: 'pregao|32|2023', documento_mantido: 173, documento_ignorado: 176 })
      );

      warnSpy.mockRestore();
    });

    it('desempata colisao pelo CNPJ do vencedor quando bate com o candidato de maior id', () => {
      mockConn.prepare(`
        INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
        VALUES (?, 'site_prefeitura', 'edital', ?, ?, ?, 'https://example.invalid')
      `).run(173, '0083/2023', 2023, 'Processo 0083/2023 - Pregão 032/2023 - Material médico-hospitalar');
      mockConn.prepare(`
        INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
        VALUES (?, 'site_prefeitura', 'edital', ?, ?, ?, 'https://example.invalid')
      `).run(176, '0069/2023', 2023, 'Processo 0069/2023 - Pregão 032/2023 - Concessão de uso');
      // vencedor extraído do próprio documento (não circular) — 173 é de
      // outra empresa, 176 é da mesma que aparece na despesa.
      mockConn.prepare(
        `INSERT INTO licitacoes_detalhes (documento_id, vencedor_cnpj, origem) VALUES (?, ?, ?)`
      ).run(173, '11111111000191', 'texto_documento');
      mockConn.prepare(
        `INSERT INTO licitacoes_detalhes (documento_id, vencedor_cnpj, origem) VALUES (?, ?, ?)`
      ).run(176, '24009094000128', 'texto_documento');
      seedDespesa({
        exercicio: 2023,
        modalidade: 'Pregão - 00322023',
        credorCnpj: '24009094000128',
      });

      repo.crosswalkDespesasDocumentos();

      expect(mockConn.prepare('SELECT documento_id FROM transparencia_despesas').get().documento_id).toBe(176);
    });

    it('ignora vencedor_cnpj de origem portal_transparencia (evita desempate circular)', () => {
      mockConn.prepare(`
        INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
        VALUES (?, 'site_prefeitura', 'edital', ?, ?, ?, 'https://example.invalid')
      `).run(173, '0083/2023', 2023, 'Processo 0083/2023 - Pregão 032/2023 - Material médico-hospitalar');
      mockConn.prepare(`
        INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
        VALUES (?, 'site_prefeitura', 'edital', ?, ?, ?, 'https://example.invalid')
      `).run(176, '0069/2023', 2023, 'Processo 0069/2023 - Pregão 032/2023 - Concessão de uso');
      // Só o candidato de maior id tem vencedor_cnpj, mas com origem
      // 'portal_transparencia' (derivado do próprio crosswalk) — não conta.
      mockConn.prepare(
        `INSERT INTO licitacoes_detalhes (documento_id, vencedor_cnpj, origem) VALUES (?, ?, ?)`
      ).run(176, '24009094000128', 'portal_transparencia');
      seedDespesa({
        exercicio: 2023,
        modalidade: 'Pregão - 00322023',
        credorCnpj: '24009094000128',
      });

      repo.crosswalkDespesasDocumentos();

      expect(mockConn.prepare('SELECT documento_id FROM transparencia_despesas').get().documento_id).toBe(173);
    });
  });

  describe('upsertDespesa — colunas derivadas', () => {
    it('grava credor_cargo, co_tce e credor_chave (PF sem CNPJ)', () => {
      repo.upsertDespesa({
        exercicio: 2026,
        empenho: '09001-000',
        credor: 'ADILSON DE SOUZA MELO - CPF/CNPJ:',
        cargo: 'MOTORISTA',
        coTce: 'TCE-42',
        valor: 45,
      });

      const row = mockConn
        .prepare("SELECT credor_cargo, co_tce, credor_chave FROM transparencia_despesas WHERE empenho = '09001-000'")
        .get();
      expect(row.credor_cargo).toBe('MOTORISTA');
      expect(row.co_tce).toBe('TCE-42');
      expect(row.credor_chave).toBe('pf-adilson-de-souza-melo');
    });

    it('PJ com CNPJ vira chave de 14 dígitos', () => {
      repo.upsertDespesa({
        exercicio: 2026,
        empenho: '09002-000',
        credor: 'EMPRESA X LTDA - CPF/CNPJ: CNPJ: 12.345.678/0001-90',
        valor: 100,
      });

      const row = mockConn
        .prepare("SELECT credor_chave, credor_cargo FROM transparencia_despesas WHERE empenho = '09002-000'")
        .get();
      expect(row.credor_chave).toBe('12345678000190');
      expect(row.credor_cargo).toBeNull();
    });

    it('getDespesas filtra por chave PF (param credor_cnpj aceita a chave)', () => {
      repo.upsertDespesa({ exercicio: 2026, empenho: '09010-000', credor: 'ADILSON DE SOUZA MELO - CPF/CNPJ:', valor: 45 });
      repo.upsertDespesa({ exercicio: 2026, empenho: '09011-000', credor: 'OUTRA PESSOA - CPF/CNPJ:', valor: 90 });

      const r = repo.getDespesas({ credor_cnpj: 'pf-adilson-de-souza-melo' });
      expect(r.total).toBe(1);
      expect(r.dados[0].credor_nome).toBe('ADILSON DE SOUZA MELO');
    });

    it('re-upsert atualiza as colunas derivadas', () => {
      repo.upsertDespesa({ exercicio: 2026, empenho: '09003-000', credor: 'FULANO - CPF/CNPJ:', cargo: 'AUXILIAR', valor: 10 });
      repo.upsertDespesa({ exercicio: 2026, empenho: '09003-000', credor: 'FULANO - CPF/CNPJ:', cargo: 'SECRETARIO', valor: 10 });

      const row = mockConn
        .prepare("SELECT credor_cargo FROM transparencia_despesas WHERE empenho = '09003-000'")
        .get();
      expect(row.credor_cargo).toBe('SECRETARIO');
    });
  });

  describe('getFilaPagamentos', () => {
    function seedLiquidado({ id, liquidacao, pagamento = null, valor = 100, tipo = 'EO - Empenho Ordinário', credor = 'FORNECEDOR X' }) {
      seedDespesa({ exercicio: 2026, valor, tipo, credorNome: credor, credorCnpj: `${id}`.padStart(14, '0') });
      mockConn
        .prepare('UPDATE transparencia_despesas SET data_liquidacao = ?, data_pagamento = ? WHERE hash_despesa = ?')
        .run(liquidacao, pagamento, `hash-2026-${seq}`);
    }

    it('lista só empenhos liquidados sem pagamento, mais antigos primeiro', () => {
      seedLiquidado({ id: 1, liquidacao: '2026-03-01' });
      seedLiquidado({ id: 2, liquidacao: '2026-01-15', valor: 500 });
      seedLiquidado({ id: 3, liquidacao: '2026-02-01', pagamento: '2026-02-10' }); // pago — fora
      seedDespesa({ exercicio: 2026, valor: 999 }); // nem liquidado — fora

      const fila = repo.getFilaPagamentos();

      expect(fila.itens).toHaveLength(2);
      expect(fila.itens[0].data_liquidacao).toBe('2026-01-15'); // mais antigo primeiro
      expect(fila.resumo.n_total).toBe(2);
      expect(fila.resumo.valor_total).toBe(600);
    });

    it('exclui ordens de pagamento (extra-orçamentárias) da fila', () => {
      seedLiquidado({ id: 1, liquidacao: '2026-01-01', tipo: 'OP - Ordem de Pagamento' });
      const fila = repo.getFilaPagamentos();
      expect(fila.itens).toHaveLength(0);
    });

    it('filtra por exercicio quando informado', () => {
      seedLiquidado({ id: 1, liquidacao: '2026-01-01' });
      seedDespesa({ exercicio: 2025, valor: 50 });
      mockConn
        .prepare("UPDATE transparencia_despesas SET data_liquidacao = '2025-06-01' WHERE exercicio_orcamento = 2025")
        .run();

      expect(repo.getFilaPagamentos({ exercicio: 2026 }).itens).toHaveLength(1);
      expect(repo.getFilaPagamentos().itens).toHaveLength(2);
    });
  });
});

describe('transparencia-repo — tipos de empenho no painel (fiscal-valores V2/V3/V7)', () => {
  const TIPO_EE = 'EE - Empenho Estimativo';
  const TIPO_EG = 'EG - Empenho Global';
  const TIPO_OP = 'OP - Ordem de Pagamento';
  const A = { credorCnpj: '11111111111111', credorNome: 'A' };
  const B = { credorCnpj: '22222222222222', credorNome: 'B' };

  beforeEach(() => {
    mockConn.exec('DELETE FROM transparencia_despesas_classificacoes; DELETE FROM transparencia_despesas; DELETE FROM documentos;');
    seq = 0;
    seedDespesa({ ...A, valor: 100 });
    seedDespesa({ ...B, valor: 50 });
    seedDespesa({ ...A, valor: 400, tipo: TIPO_EE });
    seedDespesa({ ...B, valor: 200, tipo: TIPO_EG });
    seedDespesa({ ...A, valor: 30, tipo: TIPO_OP });
  });

  it('total: valor_total só ordinário; estimativo/global à parte; OP fora', () => {
    const { total } = repo.getPainelResumo({ exercicio: 2026 });

    expect(total).toMatchObject({
      valor_total: 150,
      valor_estimado_global: 600,
      n_empenhos: 2,
      n_empenhos_estimado_global: 2,
    });
  });

  it('invariante: valor_empenhado == valor_total + valor_estimado_global (sem OP)', () => {
    const ano = repo.getPainelResumo().porAno.find((r) => r.exercicio === 2026);

    expect(ano.valor_empenhado).toBe(750);
    expect(ano.valor_total + ano.valor_estimado_global).toBe(ano.valor_empenhado);
  });

  it('invariante: Σ porAno == total no recorte sem filtro', () => {
    seedDespesa({ ...A, valor: 25, exercicio: 2025, data: '2025-03-01' });

    const { total, porAno } = repo.getPainelResumo();

    expect(porAno.reduce((a, r) => a + r.valor_total, 0)).toBe(total.valor_total);
    expect(porAno.reduce((a, r) => a + r.n_empenhos, 0)).toBe(total.n_empenhos);
  });

  it('topCredores: ordena por ordinário e traz estimativo/global separado', () => {
    const { topCredores } = repo.getPainelResumo({ exercicio: 2026 });

    expect(topCredores[0]).toMatchObject({ credor_cnpj: A.credorCnpj, valor_total: 100, valor_estimado_global: 400 });
    expect(topCredores[1]).toMatchObject({ credor_cnpj: B.credorCnpj, valor_total: 50, valor_estimado_global: 200 });
  });

  it('invariante: Σ finalidadesEmpenho == total.valor_total', () => {
    repo.backfillClassificacoesDespesas({ force: true });

    const { total, finalidadesEmpenho } = repo.getPainelResumo({ exercicio: 2026 });

    expect(finalidadesEmpenho.reduce((a, f) => a + f.valor, 0)).toBe(total.valor_total);
  });

  it('invariante: Σ categorias econômicas == total.valor_total (abas "mesmo gasto")', () => {
    seedDespesa({ ...B, valor: 70, categoriaEconomica: '4.4.90.51.00 - OBRAS' });
    seedDespesa({ ...B, valor: 9, categoriaEconomica: null });
    seedDespesa({ ...A, valor: 500, exercicio: 2025, data: '2025-03-01' });

    const { total } = repo.getPainelResumo({ exercicio: 2026 });
    const categorias = agregadosRepo.getAgregadoPorCategoriaEconomica({ exercicios: [2026] });

    expect(categorias.reduce((a, c) => a + c.valor_total, 0)).toBe(total.valor_total);
    expect(categorias.reduce((a, c) => a + (c.valor_estimado_global || 0), 0)).toBe(total.valor_estimado_global);
  });

  it('tiposEmpenho continua listando todos os tipos (composição informativa)', () => {
    const { tiposEmpenho } = repo.getPainelResumo({ exercicio: 2026 });

    expect(tiposEmpenho.map((t) => t.tipo.slice(0, 2)).sort()).toEqual(['EE', 'EG', 'EO', 'OP']);
  });
});

describe('transparencia-repo - vinculados, resumo por documento e top credores (fiscal-valores)', () => {
  const TIPO_EE = 'EE - Empenho Estimativo';
  const TIPO_OP = 'OP - Ordem de Pagamento';

  beforeEach(() => {
    mockConn.exec('DELETE FROM transparencia_despesas_classificacoes; DELETE FROM transparencia_despesas; DELETE FROM documentos;');
    seq = 0;
    mockConn.prepare(
      `INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
       VALUES (1, 'site_prefeitura', 'edital', '1/2026', 2026, 'Pregão 1/2026', 'https://x/1'),
              (2, 'site_prefeitura', 'edital', '2/2026', 2026, 'Pregão 2/2026', 'https://x/2')`
    ).run();
  });

  it('vinculados contam so ordinarios (numerador e denominador no mesmo universo)', () => {
    seedDespesa({ valor: 100, documentoId: 1, modalidade: 'Pregao - 00012026' });
    seedDespesa({ valor: 50 });
    seedDespesa({ valor: 900, documentoId: 2, tipo: TIPO_EE, modalidade: 'Pregao - 00022026' });

    const { total, porAno } = repo.getPainelResumo({ exercicio: 2026 });

    expect(total).toMatchObject({ n_empenhos: 2, n_empenhos_vinculados: 1, n_licitacoes_vinculadas: 1 });
    expect(porAno[0]).toMatchObject({ n_empenhos: 2, n_empenhos_vinculados: 1, n_vinculados: 1 });
    expect(total.n_empenhos_vinculados).toBeLessThanOrEqual(total.n_empenhos);
  });

  it('resumo por documento: ordinario em valor_empenhado, estimativo/global a parte, OP fora', () => {
    const mod = 'Pregao - 00012026';
    seedDespesa({ valor: 100, documentoId: 1, modalidade: mod });
    seedDespesa({ valor: 300, documentoId: 1, modalidade: mod, tipo: TIPO_EE });
    seedDespesa({ valor: 40, documentoId: 1, modalidade: mod, tipo: TIPO_OP });

    const r = repo.getResumoFinanceiroPorDocumento(1);

    expect(r).toMatchObject({ n_empenhos: 1, valor_empenhado: 100, valor_estimado_global: 300 });
  });

  it('top credores nao lista folha de pagamento (igual a lista /credores)', () => {
    seedDespesa({ valor: 5000, credorCnpj: '18557553000105', credorNome: 'FOLHA DE PAGAMENTO - RITAPOLIS PREFEITURA' });
    seedDespesa({ valor: 10, credorCnpj: '11111111111111', credorNome: 'FORNECEDOR REAL' });

    const { topCredores } = repo.getPainelResumo({ exercicio: 2026 });

    expect(topCredores.map((c) => c.credor_nome)).toEqual(['FORNECEDOR REAL']);
  });
});

describe('transparencia-repo - enriquecerDetalhesComEmpenhos nao inventa valor final (fiscal-valores V2/V6)', () => {
  const TIPO_EE = 'EE - Empenho Estimativo';
  const TIPO_OP = 'OP - Ordem de Pagamento';
  const MOD = 'Pregao - 00012026';
  const A = { credorCnpj: '11111111111111', credorNome: 'EMPRESA A' };
  const B = { credorCnpj: '22222222222222', credorNome: 'EMPRESA B' };

  beforeEach(() => {
    mockConn.exec('DELETE FROM licitacoes_detalhes; DELETE FROM transparencia_despesas_classificacoes; DELETE FROM transparencia_despesas; DELETE FROM documentos;');
    seq = 0;
    mockConn.prepare(
      `INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
       VALUES (1, 'site_prefeitura', 'edital', '1/2026', 2026, 'Pregão 1/2026', 'https://x/1')`
    ).run();
    mockConn.prepare('INSERT INTO licitacoes_detalhes (documento_id) VALUES (1)').run();
  });

  const detalhe = () => mockConn.prepare('SELECT * FROM licitacoes_detalhes WHERE documento_id = 1').get();

  it('identifica o vencedor pelo maior valor ORDINARIO mas deixa valor_final vazio (empenhado nao e homologado)', () => {
    seedDespesa({ ...A, valor: 100, documentoId: 1, modalidade: MOD });
    seedDespesa({ ...B, valor: 40, documentoId: 1, modalidade: MOD });

    const n = repo.enriquecerDetalhesComEmpenhos();

    expect(n).toBe(1);
    expect(detalhe()).toMatchObject({
      vencedor_cnpj: A.credorCnpj,
      valor_final: null,
      origem: 'portal_transparencia',
      origem_detalhe: 'empenho_agregado',
    });
  });

  it('EE/EG e OP de outro credor nao decidem o vencedor', () => {
    seedDespesa({ ...A, valor: 100, documentoId: 1, modalidade: MOD });
    seedDespesa({ ...B, valor: 9000, documentoId: 1, modalidade: MOD, tipo: TIPO_EE });
    seedDespesa({ ...B, valor: 8000, documentoId: 1, modalidade: MOD, tipo: TIPO_OP });

    repo.enriquecerDetalhesComEmpenhos();

    expect(detalhe().vencedor_cnpj).toBe(A.credorCnpj);
  });

  it('limpa vencedor derivado de empenho quando o vínculo que o originou deixou de existir', () => {
    // Arrange — vencedor gravado por um vínculo antigo; o empenho agora aponta para outro processo
    mockConn.prepare(
      `UPDATE licitacoes_detalhes SET vencedor_nome = 'EMPRESA A', vencedor_cnpj = ?,
              origem = 'portal_transparencia', origem_detalhe = 'empenho_agregado'
        WHERE documento_id = 1`
    ).run(A.credorCnpj);

    // Act
    repo.enriquecerDetalhesComEmpenhos();

    // Assert
    expect(detalhe()).toMatchObject({ vencedor_cnpj: null, vencedor_nome: null });
  });

  it('não limpa vencedor que não veio de empenho (IA, contrato, PNCP)', () => {
    mockConn.prepare(
      `UPDATE licitacoes_detalhes SET vencedor_nome = 'EMPRESA A', vencedor_cnpj = ?,
              origem = 'ia', origem_detalhe = 'resumo_ia'
        WHERE documento_id = 1`
    ).run(A.credorCnpj);

    repo.enriquecerDetalhesComEmpenhos();

    expect(detalhe().vencedor_cnpj).toBe(A.credorCnpj);
  });

  it('vinculo inexato (modalidade diferente do titulo) nao enriquece', () => {
    seedDespesa({ ...A, valor: 100, documentoId: 1, modalidade: 'Dispensa - 00012026' });

    expect(repo.enriquecerDetalhesComEmpenhos()).toBe(0);
    expect(detalhe().vencedor_cnpj).toBeNull();
  });

  it('resultado do PNCP com vários fornecedores (ou documento não canônico) não ganha vencedor de empenho', () => {
    // fiscal-valores 28/10, ressalva do achado 6: o vencedor apagado pelo PNCP voltava
    // com o maior credor de empenho, ao lado do total de vários fornecedores.
    for (const detalheOrigem of ['pncp_resultados', 'pncp_resultados_nao_canonico']) {
      mockConn
        .prepare("UPDATE licitacoes_detalhes SET vencedor_cnpj = NULL, valor_final = 5000, origem = 'pncp_orgaos', origem_detalhe = ? WHERE documento_id = 1")
        .run(detalheOrigem);
      seedDespesa({ ...A, valor: 100, documentoId: 1, modalidade: MOD });

      expect(repo.enriquecerDetalhesComEmpenhos()).toBe(0);
      expect(detalhe()).toMatchObject({ vencedor_cnpj: null, origem_detalhe: detalheOrigem });
    }
  });

  it('nao sobrescreve vencedor ja conhecido', () => {
    mockConn.prepare("UPDATE licitacoes_detalhes SET vencedor_cnpj = '33333333333333', valor_final = 777 WHERE documento_id = 1").run();
    seedDespesa({ ...A, valor: 100, documentoId: 1, modalidade: MOD });

    expect(repo.enriquecerDetalhesComEmpenhos()).toBe(0);
    expect(detalhe()).toMatchObject({ vencedor_cnpj: '33333333333333', valor_final: 777 });
  });
});

describe('transparencia-repo - enriquecimento preserva valor_final legitimo (fiscal-valores V2/V6)', () => {
  const MOD = 'Pregao - 00012026';

  beforeEach(() => {
    mockConn.exec('DELETE FROM licitacoes_detalhes; DELETE FROM transparencia_despesas_classificacoes; DELETE FROM transparencia_despesas; DELETE FROM documentos;');
    seq = 0;
    mockConn.prepare(
      `INSERT INTO documentos (id, fonte, tipo, numero, ano, titulo, url_origem)
       VALUES (1, 'site_prefeitura', 'edital', '1/2026', 2026, 'Pregão 1/2026', 'https://x/1')`
    ).run();
  });

  it('doc sem vencedor mas com valor_final de resumo_ai: ganha vencedor, mantem origem e valor', () => {
    mockConn.prepare("INSERT INTO licitacoes_detalhes (documento_id, valor_final, origem) VALUES (1, 1234, 'resumo_ai')").run();
    seedDespesa({ credorCnpj: '11111111111111', credorNome: 'EMPRESA A', valor: 100, documentoId: 1, modalidade: MOD });

    expect(repo.enriquecerDetalhesComEmpenhos()).toBe(1);

    const d = mockConn.prepare('SELECT * FROM licitacoes_detalhes WHERE documento_id = 1').get();
    expect(d).toMatchObject({ vencedor_cnpj: '11111111111111', valor_final: 1234, origem: 'resumo_ai' });
    expect(d.origem_detalhe).toContain('vencedor_empenho_agregado');
    expect(d.origem_detalhe).not.toMatch(/^empenho_agregado/);
  });
});
