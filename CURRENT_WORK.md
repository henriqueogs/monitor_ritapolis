# Current Work — Monitor Ritápolis

**Status + pendências.** Definições/arquitetura/histórico vivem em
`DEVELOPMENT_PLAN.md`; números ao vivo em `COBERTURA.md`. Este arquivo fica
enxuto de propósito — só o que está genuinamente em aberto agora. Trabalho
concluído sai daqui e vira uma entrada de histórico em `DEVELOPMENT_PLAN.md`
(ou é arquivado em `docs/archive/` se for detalhado demais pro histórico).

Ver `QUICK_SUMMARY.md` para o mapa geral dos documentos do projeto.

---

## 🏛️ Legislativo — perfil dos vereadores (aberto em 13/11/2026)

O que a fonte tem, conferido em 13/11 (local, produção e SGC ao vivo):

- `camara_votos` segue vazia: o SGC nunca registrou votação digital.
- O cadastro do SGC lista 5 dos 9 vereadores em exercício e ninguém da legislatura anterior
  (sem paginação: páginas 1–3 devolvem os mesmos 5).
- Em produção, as 147 atas têm texto por OCR, com presença e votos nominais em prosa
  ("dois votos contrários dos vereadores Luiz Paulo e Matheus"). No banco local as atas
  estão sem texto (`status_coleta = imagem`).
- Indicações (101) e requerimentos (57) cobrem 2021–2024 e trazem o autor em
  `dados_extras.autor`. A listagem não traz resposta do Executivo.
- Despesas da Câmara (diárias de vereador) não estão em `transparencia_despesas`: o portal
  coletado é só o da Prefeitura. Diária paga pela Prefeitura a homônimo antes do mandato
  não é diária de vereador.

Fases:

- [x] **Fase 1 — autoria.** Perfil por nome (slug), unindo cadastro do SGC e autores de
  proposições; indicações e requerimentos por ano, com filtro e busca; projetos apresentados.
  `src/camara/parlamentares.js`, `src/db/parlamentares-repo.js`,
  `src/services/parlamentares-service.js`.
- [x] **Vídeos das sessões (YouTube) — coleta e transcrição.** O feed do canal lista os 15
  vídeos mais recentes; a legenda automática em português vira trechos de ~1 minuto com o
  instante de cada um (`camara_videos`, `camara_video_trechos`). A VM lê o feed, mas o
  YouTube nega legenda a IP de datacenter (`LOGIN_REQUIRED`): a transcrição roda fora dela
  e entra por `scripts/transcrever-videos-camara.js` (`--pendentes` → `--exportar` →
  `--importar`). Rodada real em 13/11: 15 vídeos, 13 transcritos, 2 sem legenda.
  Pendente: validar o coletor `camara_videos` na VM (o proxy de coleta pode barrar o host)
  e só então pôr no ciclo automático; vídeos anteriores aos 15 do feed; API e tela;
  busca e IA sobre os trechos. A legenda erra nomes e números: serve para achar o trecho
  e apontar o vídeo, não para citar fala. Pré-condição (fiscal de privacidade, 19/11):
  antes de exibir ou indexar `camara_video_trechos`, filtrar nomes de quem não é agente
  público e mostrar o trecho só como link para o instante do vídeo.
- [x] **Fases 2 e 3 — sessões, frequência e votações (código pronto, falta rodar na VM).**
  Decisão do Henrique em 13/11: publicar direto, com aviso de erro na página e mecanismo
  de revalidação. IA lê cada ata (`src/ai/extrair-sessao-ata.js`) e a conferência
  determinística (`src/camara/sessao-ata.js`) só deixa passar o que o texto sustenta:
  presença/ausência com o nome na abertura da ata (ou em frase de posse de suplente),
  data com o mês na abertura e não futura, votação com trecho literal, voto nominal de quem
  é citado no trecho e cuja palavra de voto mais próxima (a favor/contra/abstenção) confere;
  nomes acima do placar são omitidos. Avisos públicos não repetem nomes descartados.
  Revalidação: `scripts/extrair-sessoes-camara.js --revalidar` confere de novo sem IA;
  texto novo (OCR) ou `VERSAO_EXTRATOR` novo reextrai. Telas: `/legislacao/camara/sessoes`
  (com cobertura de atas lidas), sessão com barra de placar, frequência por ano com mandato
  e as sessões por trás de cada número, votos no perfil, votações que citam o projeto
  (vínculo pelo número, exigido também no trecho). Proposições contadas por mandato, nunca
  somando mandatos. Rótulo neutro "ausência" para falta registrada e nome que não consta na
  ata (decisão do Henrique, 19/11). Fiscais de datas, proveniência e privacidade rodados em
  19/11; achados corrigidos.
  Pendente: rodar as 122 atas na VM (2–6 min por ata com `nemotron-3-ultra`, sequencial:
  horas); `.env` local ainda aponta para `nemotron-3-super` (404); `camara_votos` (ids do
  SGC) segue sem uso.
- [ ] **Fase 4 — diárias e gastos da Câmara.** Achar a fonte (portal de transparência da
  Câmara, CNPJ próprio) e coletar; contador por vereador e por ano.
- [ ] **Fase 5 — desfecho dos pedidos.** Cruzar indicação/requerimento com as atas
  (leitura, aprovação, ofício de resposta) para mostrar o que aconteceu com cada um.

---

## 📍 Status em 24/11/2026 — Na Lupa v4, integridade de dados e infra

Entregue entre 29/10 e 13/11 (PRs #209–#274). Plano e decisões:
[`docs/PLANO_PROXIMAS_ATIVIDADES_2026-10-29.md`](docs/PLANO_PROXIMAS_ATIVIDADES_2026-10-29.md),
diagnóstico N0 em [`docs/NA_LUPA_V4_N0_DIAGNOSTICO_2026-10-29.md`](docs/NA_LUPA_V4_N0_DIAGNOSTICO_2026-10-29.md).

- **Na Lupa v4 (trilha 1, determinística):** contrato de vertente, orquestrador e
  persistência (`src/alertas/vertentes/`), sempre em `revisao`; gate reconhece
  `vertente-*`. Vertentes: gasto atípico por categoria e empenhado acima do
  contratado (migradas); **compras repetidas** (limites de dispensa 2022–2026
  conferidos no Anexo dos decretos, exclusões de PF/folha/previdência/repasse/
  entidades, processo e adesão citados no histórico, modalidade do portal);
  **preço acima da referência** (mesmo produto e unidade; ignora peça de manutenção
  de equipamento específico). Dry-run de compras repetidas: 0 candidatos; de preço:
  0 após o ajuste (os 3 iniciais eram equipamentos diferentes sob o mesmo código).
- **Alertas 431–434 (RLM Peças) rejeitados:** os 255 empenhos constam no portal como
  "Adesão a Registro de Preços – 0012/2025" (licitação 0052/25). A lacuna era do
  acervo: faltam os processos 0052–0055/2025. Triagem de 05/11 rejeitou 217 genéricos;
  7 de eventos seguem em revisão como semente de vertente futura.
- **Dados:** coletor grava `licitacao_ref`, `modalidade` e os itens da nota fiscal
  (`transparencia_despesas_itens`); backfill 2025+ aplicado (957 empenhos com
  modalidade, 5.316 itens em 1.187 empenhos, 0 falhas). Script:
  `scripts/backfill-licitacao-modalidade.js` (dry-run; `--apply`; `--itens`).
- **Execução dos empenhos (dez/2026):** o detalhe do portal traz a tabela SUBEMPENHOS
  (anulações, liquidações e pagamentos, inclusive de EE/EG, que o CSV não traz) e o
  "Total Orçamentária" oficial — que NÃO é a soma das linhas. Gravados em
  `transparencia_despesas_movimentos` e `transparencia_despesas_execucao`; o coletor grava
  a cada empenho novo/alterado e `--detalhe-ano <ano> [--cnpj X] --apply` relê o exercício
  inteiro (pagamento chega depois) e refaz o vínculo. Próximo passo: agendar a releitura.
- **Vínculo empenho→processo:** `licitacao_ref` "00011125 / 0" = processo 111/2025 e manda
  sobre a modalidade (em adesão, a modalidade traz o número da ata do órgão gerenciador e
  casava com outra adesão da Prefeitura). Simulação em produção: 120 vínculos corrigidos,
  4 removidos, 41 novos; o histórico do empenho, quando cita o processo, confirma o código.
- **Vertente de diárias (#249–#250):** só agregada (LGPD). Crescimento compara a janela
  01/04 em diante contra o mesmo período do ano anterior, no mesmo mandato, porque a
  Lei 1.696/2025 (Decretos 73/74, 31/03/2025) trocou o regime; separa quantidade de
  empenhos de valor médio. Concentração exige top 5 com ≥ 50%.
- **Coletor (#251):** `substituirItens` usa `SAVEPOINT` (o coletor já grava dentro de
  transação; o `BEGIN` anterior derrubou um job).
- **Analista IA (trilha 2, N2):** verificador de evidências, dossiê de credor, prompt e
  runner (`src/ai/analista/`, `scripts/analista-credor.js`). #252: `analisarLote`
  sequencial, timeout de 420 s, `--lote N --saida`. #253: o verificador rejeita
  percentual/ano fora das fontes e termos como "fachada"; `--gravar-de lote.json --so
  "título|..."` grava em **revisão** os achados escolhidos (dry-run sem `--apply`).
  Lote de 12 credores (2025+) rodado na VM, ~40 min, somente leitura.
- **Saúde do pipeline:** falha esgotada e antiga (> 3 dias) vira aviso
  `falhas_antigas_sem_reprocesso`, e não derruba o workflow "Pipeline health (IA)"
  (que mandava e-mail a cada ~6 h). As 9 tarefas esgotadas foram reenfileiradas.
- **Infra:** tarefa agendada local `oci-vm-arm-tentativa` tenta criar a VM Always Free
  A1.Flex (2 OCPU/12 GB) de hora em hora, com atraso aleatório de 0–25 min e 20% de
  rodadas puladas, por 14 dias (log em `~/.oci-arm/`); sem capacidade até agora. Migração para a ARM é plano separado, com autorização.
  Servidor do ai-memory sobe no logon (tarefa `ai-memory-server`, sem janela via
  `conhost --headless`).

Fechado em 10/11: **A11** medido sob tráfego (leitura de disco da API 1,4 MB/s e load 0,14,
contra ~4,2 MB/s e ~1,0 antes: efeito confirmado). **Unidades nulas** de
`licitacoes_produtos` (7.780): 7.057 vêm de atas de resultado, que não trazem unidade na
fonte; preencher seria inventar, então ficam nulas (preço compara só com unidade conhecida).
Lixo de parser em `unidade` ('|', '| BDI 1', '-': ~1.050 linhas) fica como melhoria opcional.

**Revisão do Analista (11/11):** os 11 alertas do lote (438–448) foram conferidos contra as fontes
e **todos rejeitados**: 9 eram explicados pelas próprias fontes (rateio por fonte de recurso,
soma igual ao valor do processo, duas compras legítimas); o 443 (mata-burros × ambulância) era
defeito nosso, com vencedor/valor deduzidos de empenho lidos sem o guard (#260: o dossiê ignora
`empenho_agregado`/legado); o 448 era regularização de categoria (4.4.90.52 → 3.3.90.30) no portal.
Lição: sem conferência na fonte, a taxa de falso positivo do Analista é alta.

**Legislação (#257, #258):** vertente determinística (lei citada ausente do acervo e lacuna de
numeração do mandato). As 4 citações ausentes (Leis 1.181/2010, 1.315/2014, 1.198/2011,
1.399/2016) existem no portal: eram lacuna do acervo; coletadas por `scripts/coletar-leis-alvo.js`
e lidas por OCR local (PDF-imagem). Os alertas 449–453 foram rejeitados (453: números 1735 e 1737
de 2025 não existem no portal, mas ausência não tem fonte citável).

**Vertentes documentais — sem dados hoje:** só 66 de 574 editais têm abertura, 7 licitações têm
homologação e 37 itens têm preço estimado e final. Destrava com mais extração (resumos de IA).

**Crédito suplementar × LOA (#261, #262):** a LOA 2025 (Lei 1680/2024, 105 MB, `erro_pdf` por passar
do teto de download) foi baixada pela VM, lida por OCR local (224 páginas,
`scripts/ocr-pdf-grande.js`) e aplicada. Art. 5º: superávit e excesso de arrecadação até a
totalidade; anulação até 25% (≈ R$ 7,47 mi sobre R$ 29.885.274,61). `parseCreditoSuplementar`
(tolerante a OCR) leu 120 dos 153 decretos de 2025 (R$ 9,79 mi); no pior caso a anulação soma
R$ 5,75 mi, abaixo do teto: **sem vertente a construir**.

**Analista IA — lote 2 (#264):** o dossiê passou a trazer por empenho categoria, fonte de recurso,
pagamento e processo, e o RESUMO soma os empenhos por processo; o prompt manda checar rateio,
soma e regularização. Aceitos caíram de 29 para 13 (os falsos positivos conhecidos sumiram), mas o
que sobra é contabilidade interna ou lacuna do nosso dado: **o Analista serve como triagem
interna, não como fonte de alertas públicos**. Não há terceiro lote previsto.

**Extração sem IA (#265–#268):** os resumos de IA já traziam datas e valores com trecho citado, mas
nunca foram para as colunas. `scripts/promover-resumos-para-colunas.js` (dry-run por padrão)
promoveu abertura 66→260, valor estimado 15→83 e homologação 7→13, só quando o trecho existe no
texto do edital. A medição achou promoções erradas (typos no edital, data de pedido de orçamento,
data de inauguração rotulada "abertura"): corrigidas (docs 35, 46, 47, 360, 606) e blindadas por
regras (abertura ≤ 30 dias antes da publicação; descrição precisa falar de abertura/sessão/
propostas). Seis aberturas anteriores à publicação (188, 237, 358, 365, 2437…) conferidas: o edital
confirma a data; a "publicação" do site é a data de cadastro.

**Vertentes documentais — conclusão:** sem base. `data_publicacao` do site não é a publicação
oficial (181 de 260 editais "publicados" < 8 dias antes da abertura), e o único empenho anterior à
abertura era promoção errada. Sem vertente de datas incoerentes.

**Unidades (#269):** 1.515 linhas de `licitacoes_produtos.unidade` com lixo de parser ('|',
'| BDI 1', '-', datas, parágrafos) anuladas por `scripts/limpar-unidades-lixo.js`.

**ai-memory:** tarefa `ai-memory-server` (conhost `--headless`) validada em logon real de 11/11,
sem janela; tarefa de validação temporária removida.

**Campanha de resumos históricos — diagnóstico (24/11):** os resumos estão completos (2.267 de 2.268 docs
com texto). A campanha andava a ~77 docs/dia porque `factsSignature` (policy.js) era O(n²) sobre ~28 mil
jobs `facts` ok: cada `facts` e cada `analysis` levava ~3 min (era 1–8 s até a semana 43), e o orçamento
de 240 min/dia acabava. Corrigido no #273 (JOIN, 2,8 s). O guard R2 chegava com 5–12 h de atraso (cron do
GitHub) e o limite de 8 h pausava backup e pipeline (`guard_stale`): limite 14 h no #274. Faltam: `facts`
(~250 docs), `items` de 426 editais (falha de validação: tabela×linhas, citação, schema `too_big` 70
caracteres), `anexo-summary` de 399 anexos com `texto_baixa_qualidade_ocr` (re-OCR), e os históricos
`source-check` (2.248) e `expenses` (140), parados desde 01/10 por prioridade.

Pendências diretas: confirmar a velocidade da campanha após o deploy do #273 (docs/dia e `duration_ms` de
`facts`), tratar as falhas de `items` e `anexo-summary`, VM ARM (nova rodada de 14 dias iniciada em 23/11
após 666 tentativas sem capacidade).

## Referência — status em 04/11/2026

Diagnóstico, evidências e critérios de conclusão em
[`docs/STATUS_DESENVOLVIMENTO_2026-11-04.md`](docs/STATUS_DESENVOLVIMENTO_2026-11-04.md).
O acompanhamento por requisito, com os aceites ainda abertos, está em
[`docs/PENDENCIAS_ATIVAS.md`](docs/PENDENCIAS_ATIVAS.md). Este resumo substitui
os números e a ordem sugerida em 28–29/10 abaixo.

- **Código/produção:** #220–224 integrados, VM em `d449c26`, CI e deploy
  verificados. A contagem integral de falhas ganhou índices; saúde pública
  respondeu em 569 ms após aquecimento (antes excedia 40 s). Uma amostra não
  comprova desempenho sustentado. Disco 42%; manter os limites da campanha.
- **Dados:** 2.348 documentos; 2.254 com pelo menos 50 caracteres. Três textos
  sem qualquer resumo `ok` (992, 1566, 1860). Oito recentes com texto, nenhum
  sem resumo atual no check das 03h48 (Brasília).
- **Gargalo:** 1.476 execuções de `facts` / 201 documentos e 1.474 de `analysis`
  em 24 h. Datas técnicas de resumos de anexos mudam a assinatura e geram
  retrabalho. PR #220 integrado e publicado em `4addab6`, 04/11 às 22h01
  (Brasília); comparação de 24 h ainda pendente.
- **Monitoramento/recuperação (22h39 Brasília):** API conta todas as falhas e
  mostra dez detalhes. PNCP 41716 recuperado e concluído. Os três resumos
  (992, 1566, 1860) estão pendentes, ainda sem resultado atual. Cinco tarefas
  de itens terminaram em timeout; retomadas limitadas preservaram checkpoints,
  tentativas e orçamento e não resolveram o conjunto. Há 490 etapas para
  revisão: 489 documentais em 366 documentos e uma coleta. Não confundir
  tarefas com documentos. Manifesto de triagem exportado, piloto ainda aberto.
- **Na Lupa:** um publicado, 224 em revisão, 81 rejeitados. N1 tem contrato,
  persistência e dois detectores migrados. D1/D2 integrados; zero unidades
  `undefined`, mas 7.779 nulas. Suspeitas IA só internas.
- **RAG público:** estacionado por decisão de 29/10. Não indexar nem habilitar.

### Prioridades atuais

1. Medir efeito das correções #220–224 em 24 h, latência/I/O e avanço útil.
2. Resolver cinco timeouts de itens e três resumos; validar alternativas de
   modelo com o contrato e as fontes, sem trocar o modelo global por hipótese.
3. Medir drenagem de facts, source-check e despesas históricas.
4. Triar revisões por documento/motivo e fazer piloto de dez recuperações.
5. Na Lupa: avaliar N1 e protótipo N2 interno com 20 dossiês; depois compras
   repetidas com cruzamento documental e divergências entre documentos.
6. OCR/unidades ausentes; transparência e núcleo agnóstico conforme demanda.

PRs herdados: #218 em integração com limite de idade e observabilidade;
#199 e #192 com conflitos. #182 encerrado por redundância (diff vazio e
Analytics confirmado: 335 visitantes / 392 pageviews na janela retornada
01/11–05/11 UTC). Issue #133 encerrada: documentação usa o endpoint real de
saúde. A medição histórica do #132 foi preservada separadamente, sem ser
usada como diagnóstico atual.

Recuperação seletiva e IDs das nove falhas:
[`docs/RECUPERACAO_SELETIVA_2026-11-04.md`](docs/RECUPERACAO_SELETIVA_2026-11-04.md).

## Referência histórica — status em 28/10/2026

Fonte: `git log` de `master` (PRs #167–#205) + leitura da produção (VM, só leitura).

**Produção (28/10 22:54 UTC):** `/api/saude/pipeline` `ok`, 0 falhas reais, 0 erros 429.
Campanha 200/200 docs em 24 h, mas 100% do orçamento (197 min) foi `facts`;
`sem_resumo_com_texto`=3 (era 545), `documentos_recentes.sem_resumo`=0. Fila:
`waiting.historical_budget`=1136, `pending` facts 200 / source-check 893, 10 docs
aguardando revisão. Último resumo ok 26/10 (`nemotron-3-ultra-550b`). Flags:
`DESCOBERTAS_SCHEDULER_ENABLED=false`; `AI_ASK_ENABLED` não definido (= desligado);
`sqlite-vec` já instalado na VM. **VM:** vmstat com ~52% de CPU roubada (steal) e
~30% de iowait, 363 MB disponíveis, swap 189/2047 MB, disco 39% — a VM está
estrangulada pelo hypervisor, não por falta de RAM.

**Entregue desde 19/10:**
- **Núcleo agnóstico (Fase 3):** ente/identidade do município em
  `municipios/<slug>/municipio.json` (ADR 0007), frontend lê o mesmo JSON,
  `docker compose up` com município de exemplo, prompts de IA via ente.
- **RAG/IA:** UI `/perguntar`, busca lexical por nº de documento (`N/AAAA`),
  índice vetorial em WAL, timeout de IA 180 s, JSON inválido vira erro
  transitório (até 3 tentativas), resumo fora do contrato tenta de novo.
  Vercel BotID protege a pergunta à IA.
- **Alertas (Na Lupa):** tela de revisão com evidências/regra/revalidação,
  detector "empenhado acima do contratado", gate de publicação próprio; geradores
  de ruído desligados.
- **PNCP:** sincronização semanal de vencedores e valores homologados corrigida
  (3 rodadas do `fiscal-valores`; número de controle normalizado; escritas de
  texto/coleta/IA não reescrevem resultado do PNCP). Frontend: "Valor
  homologado (ano)", rótulo por origem.
- **Operação/segurança:** diagnóstico da VM com CPU roubada (steal) e CPU por
  processo; `next` 16.4.2, `npm audit` (zod, body-parser, undici); retry de rede
  no frontend; log de estouro de rate limit; Vercel Web Analytics.
- **SEO:** `og:image` por página, metadados específicos, botão WhatsApp.

## Planejamento anterior — 28–29/10 (prioridades atuais acima)

1. **Confirmar PNCP em produção:** rodar a sincronização de vencedores, checar
   `valor_homologado` na UI e que nenhum total mistura estágios (§11.1).
2. **VM lenta (A11 abaixo):** o coordenador reexecuta o planejamento inteiro após
   cada tarefa ok → ~100 MB+ lidos e segundos de event loop por tarefa. Corrigir
   (replanejar só o documento da tarefa / limitar frequência) antes de mexer em
   paralelismo (A7).
3. **Resumos (Fase A abaixo):** medir `docs_24h` e `sem_resumo_com_texto` após
   A9/A10; seguir com A3 (`limite_tamanho`), A4 (`contrato_rejeitado`), A6 (alerta
   de ritmo), A5/A8 (fila de revisão, `source-check`/`facts`).
4. **IA/RAG (`/perguntar`): ESTACIONADO** (decisão 29/10) — falta analisar o
   conteúdo todo e o uso interno de IA já tem limite; abrir a terceiros está longe.
5. **Na Lupa v4 (refatoração):** panorama de inconsistências e gastos em várias
   vertentes, **híbrida**: trilha determinística (verificado) + trilha "Analista
   IA" que levanta suspeitas/absurdos com evidência verificada mecanicamente
   (revisão humana primeiro). Padrão da #57. Plano e fases N0–N6 em
   `docs/PLANO_PROXIMAS_ATIVIDADES_2026-10-29.md`; N0 concluído em
   `docs/NA_LUPA_V4_N0_DIAGNOSTICO_2026-10-29.md` (achado: `unidade="undefined"` em 36%
   dos produtos bloqueia vertentes de preço). Scheduler segue desligado.
6. **Fase 3:** textos de página do frontend via ente; contrato `Coletor`; parâmetros
   por porte.
7. **Backlog:** OCR Câmara/Prefeitura (Fase C), observabilidade de deep-links
   fora de datacenter, transparência (fonte de recurso, emendas×empenhos, `coTce`).

---

## ✅ Concluído — Publicação (MVP)

Deploy em produção desde 28/08/2026 (API em VM Oracle Cloud Always Free +
systemd + Caddy, frontend na Vercel, deploy automático nos dois lados a
cada merge em `master` — ver `docs/DEPLOY.md`). Autenticação admin evoluiu
além do Basic Auth original: login com sessão real (`admin_users`/
`admin_sessions`, `/login`, `src/auth/admin-session.js`). Ver
`.specs/STATE.md` pro fechamento formal da spec.

## ✅ Concluído — Câmara Municipal + Folha Salarial + operação de produção

Ver `DEVELOPMENT_PLAN.md` §4 (v0.10) pro resumo completo: migração Oracle
Cloud, fix do fd-leak do litestream, Folha Salarial (13.648 registros),
Câmara Municipal (legislação + projetos + vereadores), mutex entre
schedulers de background, cache de fetch corrigido (`unstable_cache`
sobrevivendo a `force-dynamic`), `vm.swappiness`/timer de restart semanal.

## ✅ Concluído — Performance: site lento pra iniciar (diagnóstico + fix, deploy 22/09/2026)

Home levava ~8 s em cache frio porque um *server component* aguardava `POST
/coletas/sincronizar-prefeitura` (5 áreas da Prefeitura em série, ~9 s) e os
agregados da API (`/transparencia/resumo` 5–10 s na VM) não tinham cache nem
cache de página SQLite; function do Vercel rodava em `iad1`. Diagnóstico e
plano em fases (evidências, aceite, arquivos) em
`docs/PLANO_PERFORMANCE_CARREGAMENTO.md`. Todas as 5 fases implementadas,
testadas (2067 testes, 213 suites) **e confirmadas em produção em 22/09**:

- [x] Fase 1 — `PrefeituraAutoSync` virou client component (fire-and-forget);
  `checkPrefeituraSyncOnPortalOpen` responde na hora e verifica as 5 áreas em
  paralelo em background (`state.checking` evita duplicar); rota responde `202`.
- [x] Fase 2 — `src/utils/memo-ttl.js` (TTL 10 min) aplicado em
  `getPainelTransparencia`, `getGastosPanorama`,
  `getPainelCidadao`/`getEstatisticas`/`getInteligenciaPanorama`/`getCoberturaPorAno`
  (novo `src/services/painel-cidadao-service.js`, sem mexer no monólito);
  invalidação central via `src/services/cache-registry.js` ao fim de coleta;
  `Cache-Control: s-maxage=600` nos 6 endpoints de agregado.
- [x] Fase 3 — `PRAGMA cache_size`/`mmap_size`/`temp_store` em
  `src/db/connection.js` (config via env); `warmUpAgregados()` no boot de
  `scripts/api.js`.
- [x] Fase 4 — `frontend/vercel.json` (`regions: ["gru1"]`); confirmado que
  nenhum server component aguarda POST/no-store no caminho de render.
- [x] Fase 5 — `tests/e2e/home-tempo.spec.js` (@perf, guardrail < 3s) +
  regra documentada: nenhum server component aguarda rede não-cacheada;
  side effects (sync, coleta, log) sempre client-side ou scheduler.
- [x] **Medido em produção 22/09**: home fria `total` 0,42 s (era 8,1 s);
  `x-vercel-id: gru1::gru1::…` (era `gru1::iad1`); `Cache-Control:
  s-maxage=600` presente no `/transparencia/resumo`; VM com `memAvailableMb:
  261` pós-warm-up (workflow `vm-capacity-check` disparado manualmente,
  status `ok`, bem acima do limiar de 150 MB — não precisou reduzir
  `SQLITE_CACHE_KB`).

**Follow-up 22/09** — achado adicional: `HomePage` ainda fazia um único
`Promise.all` de 4 fetches antes de renderizar qualquer coisa (hero/quick
links ficavam presos atrás do agregado mais lento). Corrigido: `HomePage`
virou sync, hero/quick links renderizam na hora; hubs (`HomeHubsData`) e
fontes oficiais (`LimitsAndSourcesData`) viraram componentes async isolados,
cada um no seu `<Suspense>` com skeleton próprio.

## 🧭 Iniciativa — Camada de IA analítica (RAG) + núcleo agnóstico (iniciada 15/10/2026)

Plano completo em `docs/PLANO_IA_RAG.md`; decisões em `docs/adr/` (0001–0006, status
*proposto*). Fases: 0 fundações (portas, spikes `sqlite-vec` e custo, eval harness) →
1 RAG sobre licitações → 2 ferramentas analíticas → 3 núcleo agnóstico → 4 multi-tenant.
- [x] Plano + ADRs escritos (aguardando revisão/aceite)
- [~] Fase 0 — spikes S1/S2 concluídos (`docs/spikes/S1-S2-sqlite-vec.md`): `sqlite-vec` ok na VM (x86_64, 954 MB RAM); `bge-m3` morto → `nemotron-3-embed-1b` (2048 dim); **pendente**: preço do modelo e `NVIDIA_EMBED_MODEL` no `.env` da VM; portas + testes de contrato (`src/ai/ports`) e eval harness de recuperação (`npm run eval:recuperacao`) prontos; runner de geração (`npm run eval:ia`, PR empilhado) pronto; falta dataset real de 30–50 perguntas; adaptador `sqlite-vec`, busca híbrida, `perguntar()`/rota (desligada) e job de indexação (`npm run ia:indexar`) prontos em PRs empilhados; UI `/perguntar` pronta (noindex, fora da navegação); falta instalar `sqlite-vec` na VM, indexar e ligar `AI_ASK_ENABLED`

## 🎯 Próximos passos (plano de 14/10/2026) — melhorar resumos primeiro

Fotografia ao vivo (`/api/saude/pipeline`, 15/10 00:27 UTC): status `ok`, 0 falhas
reais, 0 erros 429 do provider, CI verde, VM sem alerta. Mas a campanha está
**abaixo do alvo**: 47 docs/24 h (meta 200), `sem_resumo_com_texto`=545,
`pendentes`=192, `waiting.historical_budget`=1126 (fila esperando orçamento).
Pipeline: `anexo-summary` 405 failed vs 421 ok; `items` 206 failed vs 55 ok;
`collection` 62 failed; `extract` 25 failed (categorias: `revisao_fonte`,
`contrato_rejeitado`, `limite_tamanho`). `ia.scheduler.ultimo_ciclo` = null.
Obs.: `curl` na home dá 429 — é o Challenge do firewall Vercel, não queda.

### Fase A — Resumos (prioridade)
- [x] **A1. Por que 47/200?** Sem acesso à VM (SSH de produção negado nesta
  sessão), análise por código (`src/pipeline/queue.js` `claim`). Hipóteses:
  (1) o orçamento é por **tarefa**, não por doc: cada doc gasta extract+summary+
  items+integrated+facts(+anexo) — 4 h/47 docs ≈ 5 min/doc, não 45 s;
  (2) `pipeline_runs` registra **toda** execução histórica, inclusive as que
  falham/dão timeout (até 10 min) e lease expirado (grava 600000 ms fixos) —
  `items` 206 e `anexo-summary` 405 failed queimam orçamento sem gerar resumo;
  (3) janelas diferentes: `docs_24h` é rolante, o orçamento zera à 03:00Z.
  **Medido em produção (15/10, `campanha.consumo_24h`, 24 h):** `items` 32
  execuções, 10 docs, **32 erros, 188 min** (~6 min cada, perto do timeout de
  10 min) — 78% dos 240 min do orçamento; `summary` 28 execuções, 28 docs, 0
  erros, 29 min; `anexo-summary` 26 exec., 17 erros, 21 min; `integrated` 3 exec.
  (2 min); `facts` 4 exec. (0 min). Hipótese 2 **confirmada**: `items` falha
  100% e queima o orçamento sem gerar resumo (causa da falha = A2).
  **Fix A1b (implementado em 15/10, PR da branch `orcamento-historico-falhas`):**
  1. `pipeline_runs` ganha coluna `ok` (migração `ALTER TABLE` guardada por
     `PRAGMA table_info` — o `CREATE IF NOT EXISTS` não altera a tabela da
     produção); `finish()` grava `ok = !error`; lease expirado grava `ok = 0`.
  2. `claim()`: `spent` e o teto de docs/dia passam a contar só `ok = 1`
     (falha não queima orçamento nem "vaga" de doc).
  3. Válvula de segurança: tempo gasto em runs `ok = 0` tem teto próprio
     (`PIPELINE_HISTORICAL_FAIL_BUDGET_MS`, padrão 25% do orçamento) — sem ele,
     falhas não contadas deixariam a VM tentando e falhando sem limite
     (retries já são limitados a 3, mas há >600 jobs failed).
  4. Testes em `queue.test.js`: falha não consome orçamento; falha acima do teto
     bloqueia histórico; recente (`historical = 0`) segue intocado.
  **Backfill (15/10):** a migração marca `ok = 0` nas execuções antigas cujo job
  guarda erro (senão as falhas de antes do deploy seguiam queimando o orçamento
  do dia). Medido na produção em 15/10 desde 03:00Z: 148 min de sucesso + 91 min
  de falha — com o teto padrão de falhas (25% de 240 = 60 min) o histórico
  continua bloqueado até zerar o dia; para retomar antes, subir
  `PIPELINE_HISTORICAL_FAIL_BUDGET_MS` no drop-in da VM (ex.: 7200000), ciente
  de que `items` segue falhando 100% (A2).
  Variável nova: `PIPELINE_HISTORICAL_FAIL_BUDGET_MS` (opcional). Após o deploy,
  conferir em `consumo_24h` que `docs_24h` sobe e `min` de `items` deixa de dominar.
  Risco: o orçamento deixa de limitar tempo real de IA/dia (falhas somam por
  fora) — por isso o item 3. Não resolve a causa das falhas (A2–A4).
- [ ] **A2. `items` (79% failed no total)** — lido na produção (15/10, só leitura).
  Causa de custo: `items` lê o PDF inteiro em fatias de 8 min e **um único
  trecho que falha a evidência derruba o documento todo** (política de
  fidelidade: não trunca nem omite linhas). Um doc (entity 229) gastou 15
  fatias/117 min e terminou em "citacao nao encontrada; exige revisao"; dois
  docs somaram 168 dos 188 min de `items` em 24 h. Erros por tipo (total
  histórico, 217 failed): tabela contradiz linhas 68; citação não encontrada 23;
  `too_big` (>700 chars) 20; campo string ausente (`invalid_type`) 13; demais
  gates de evidência ~25; timeout 3. A maioria são gates funcionando — o
  problema é o **custo antes de falhar**, não os gates.
  **Distribuição medida (15/10, 278 jobs `items`):** 60 ok (mediana 2,1 min, máx
  19 min) × 217 failed; 203 failed < 10 min (337 min no total), 12 failed entre 10
  e 30 min (201 min), só 2 passaram de 30 min (117 e 51 min) e **nenhum** ok
  passou de 19 min. **Feito (2):** teto de **30 min por documento** em `items`
  histórico (`PIPELINE_HISTORICAL_ITEMS_JOB_CAP_MS`): passou disso, o job vai para
  revisão (`exige revisao`, sem alerta) mantendo os checkpoints, em vez de
  ganhar outra fatia de 8 min. Recente não tem teto. Reprocessar: reenfileirar o
  job (retoma dos checkpoints).
  **Feito:** teto diário para `items` histórico (`PIPELINE_HISTORICAL_ITEMS_BUDGET_MS`,
  padrão 25% do orçamento; qualquer resultado conta) — `summary` deixa de
  esperar atrás de `items`. **Em aberto (decisão de produto):** abortar cedo no
  primeiro trecho irrecuperável em vez de ler o resto; tolerar `too_big`/campo
  ausente (hoje contraria a regra "nunca truncar"); prompt para citações.
- [x] **A2c. Extração de itens local** (`scripts/itens-local.js`,
  `src/ai/itens-local.js`): para editais que o teto de 30 min mandou para
  revisão. `exportar --revisao` (VM, leitura) → `gerar pacote.json resultado.json`
  (sua máquina, sem teto de tempo) → `aplicar resultado.json [--apply]` (VM,
  dry-run por padrão). Na aplicação a VM **revalida** texto, anexos, cobertura,
  contrato e citações com `assessItemsResult`; arquivo adulterado ou fonte
  alterada é recusado. Checkpoints da VM não são reaproveitados.
- [x] **A10. JSON do resumo com aspas soltas** (jobs 6098/1022 e família): o
  modelo copia trechos do texto oficial com `"` de OCR (`Programa... ...".: 1202`)
  sem escapar e o JSON quebra — **determinístico**, retry com outra temperatura
  não resolve (reproduzido localmente: 3 de 5 chamadas). `parseSummaryResponse`
  agora escapa a aspa que fechou a string antes da hora (só em erro "after
  property value/array element", nunca quando é aspa+aspa = vírgula faltando).
  Saídas reais capturadas passam no parse e no contrato. Resumo de **anexo**
  (`extractJsonObject`) e demais módulos com parse próprio ainda sem o reparo.
  Job 6086 (decreto 992) é outro caso: latência do provedor (timeout 120 s em 2
  de 3 chamadas; 61 s quando responde), não JSON.
- [x] **A9. Vagas diárias priorizam quem não tem resumo** (`planAi`): medido em
  19/10 — `docs_24h` = 200 (teto), mas só 17–28 resumos/dia (`sem_resumo` 517→449
  em 4 dias): o planejador ia do mais novo ao mais antigo e os `facts` de docs de
  2025 enchiam as 200 vagas, enquanto 2017–2022 esperavam o resumo. Agora a
  ordem é: recentes → históricos **sem resumo ok** → históricos que só precisam
  de etapas seguintes (cada grupo, mais novo primeiro). Conferir após o deploy:
  resumos/dia > 50 e `sem_resumo_com_texto` caindo mais rápido.
- [x] **A2b. Cadeia por documento** (`planner.js`, `planDocument`): summary →
  anexos → (edital: items → integrated) → facts. Antes, `items` em revisão
  (`failed`) fazia `return` e **travava `facts` do edital para sempre** (10
  editais de 2026 sem facts/integrated em 15/10; o teto de 30 min por doc
  aumentaria isso). Agora `facts` segue; `integrated` espera `items` válido.
  Cobertura medida em 15/10: editais 2019–2025 com items 100%; 2026 73/83.
- [x] **A11. Planejamento global após cada tarefa (achado 29/10, VM).** Medido por
  SSH (só leitura): `steal` 46–61% em picos (VM.Standard.E2.1.Micro, 1/8 OCPU;
  8,6% desde o boot), iowait 30–48%, `scripts/api.js` leu 77 GB em ~3,7 h
  (~5,8 MB/s). Causa provável: `coordinator.js` zera `planningAt` ao fim de toda
  tarefa ok, então `plan()` + `planAi()` rodam a cada ~10 s de `facts`
  (1073 execuções/24 h), cada vez varrendo os 2.345 docs (`SELECT * FROM documentos`
  3,3 s/38 MB; `DISTINCT` de resumos ok 1,8 s/45 MB; consulta de `source-check`
  0,7 s/9 MB — ≈ 6 s e 90 MB **só nessas 3 leituras**, fora o `planDocument` por
  documento). `node:sqlite` é síncrono: cada plano trava o event loop da API.
  Além disso `cache-registry.invalidarTodos()` roda após toda tarefa ok, derrubando
  os agregados de 10 min. `ritapolis.db` = 2,4 GB para ~430 MB de cache de página.
  **Fix proposto (TDD):** após tarefa ok, replanejar só a entidade (`planDocument`)
  e manter o plano global a cada 5 min; invalidar cache só em tarefas que mudam
  dado público; trocar `SELECT *` por colunas necessárias. Aceite: `read_bytes` do
  api.js e iowait caem; `docs_24h` mantém 200.
  **Implementado 29/10** (`planEntidade`, `escopoReplanejamento`, invalidação de cache
  com piso de 1 min). Após o deploy medir `read_bytes` do api.js e iowait; `SELECT *`
  do plano global (a cada 5 min) segue.
- [ ] **A3. `limite_tamanho` em `collection`**: chunking/map-reduce em vez de
  rejeitar documentos grandes.
- [ ] **A4. `contrato_rejeitado`**: ver prompts/schema; o modelo erra chave
  (já houve `evidencias_usada`) — decidir entre tolerância no parser e
  reforço no prompt.
- [ ] **A5. Fila de revisão** (10 docs aguardando): esvaziar no admin; definir
  SLA para não virar acúmulo silencioso.
- [ ] **A6. Alerta de ritmo**: `campanha_abaixo_da_meta` quando `docs_24h` <
  50% do limite com fila — hoje só alerta por 429 e "sem progresso" (36 h).
- [ ] **A7. Decidir etapa 3** só depois de A1: se o gargalo é tempo/tarefa,
  subir limite não adianta; paralelismo exige RAM (VM 954 MB).
- [ ] **A8. `source-check` pendente (891) e `facts` (191)**: confirmar que
  drenam ou se estão presos.

### Fase B — Na Lupa
- [ ] Avaliar fila de revisão com o mantenedor; rodar novo lote de 20; só então
  religar `DESCOBERTAS_SCHEDULER_ENABLED` (hoje false; 1 público, #57).

### Fase C — OCR Câmara/Prefeitura
- [ ] Aplicar OCR de indicações, resoluções, requerimentos, leis complementares
  e 53 imagens da Prefeitura (fluxo local→JSON→VM por `url_pdf`); cada doc
  aplicado alimenta a fila de A.

### Fase D — Operação
- [ ] Reconfirmar swap da VM e edge requests da Vercel (pendentes desde 17/09).
- [ ] Observabilidade de deep-links fora de datacenter (Worker/proxy).
- [ ] Corrigir contagem de testes citada em "Como retomar" (1041 vs 2067).

### Fase E — Transparência (backlog abaixo)
- [ ] Fonte de recurso → emendas×empenhos → `coTce` → busca unificada →
  detector atípico no scheduler.

**Ordem sugerida:** A1 → A2/A3/A4 (em paralelo, arquivos distintos) → A6 → A5/A8
→ B → C → D → E.

## ⏳ Pendente — Transparência: dados e vinculação (pós Empenhos v2, 02/07/2026)

Entregue em 02/07 (Empenhos v2): página `/empenho/[id]`, painel "Pra onde
vai o dinheiro" por categoria cidadã (`/transparencia/categoria/[slug]`),
lista geral `/transparencia/empenhos` com busca FTS, PeriodoSelector
genérico e detector de gasto atípico nas Descobertas
(`npm run alertas:empenhos`, thresholds em /admin/alertas). Ficam:

- [x] **Validar receita LOA** (06/07) — nível-1 estava correto (2024: R$ 34M
  previsto, plausível; o R$ 215M do registro era a soma bruta da hierarquia).
  O problema real era o numerador: a % de execução somava ordens de
  pagamento junto com empenhos; `porAno.valor_empenhado` (sem OP) corrige.
  Cards de execução orçamentária desbloqueados.
- [x] **Fila de pagamentos** (06/07) — seção "quem está esperando receber"
  em /transparencia (391 liquidados não pagos, R$ 1,58M, desde jun/2023);
  `getFilaPagamentos` + `GET /api/transparencia/fila-pagamentos`.
- [ ] **Análise de fonte de recurso** — dependência de transferências
  (próprios R$ 48M vs FUNDEB/SUS/convênios); seções por fonte já existem
  na página de categoria, falta a visão dedicada.
- [ ] **Cruzamento emendas × empenhos** (`emendas-repo` já existe).
- [ ] **`dados_extras.coTce`** — acompanhamento TCE-MG por empenho.
- [ ] **Busca unificada multi-índice na navbar** (documentos + empenhos);
  hoje /acervo oferece link contextual pra busca de empenhos.
- [ ] **Detector de gasto atípico no scheduler** — hoje CLI manual;
  integrar ao ciclo diário de descobertas quando o tom estiver validado
  com o feed real.

- [x] **Backfill despesas 2019–2022** (06/07) — `ANO_INICIO` virou
  `config.transparenciaAnoInicio` (`TRANSPARENCIA_ANO_INICIO`, default 2019)
  e a coleta histórica foi disparada. Atenção: a coleta diária agora percorre
  2019+ (o skip é por dia, anos fechados são re-coletados a cada ciclo — o
  custo subiu; otimizar o skip de anos fechados é follow-up se pesar).
- [x] **Vinculação empenho↔licitação** (28/08) — número "13–23%" acima estava
  desatualizado (pré-PR#16). Real hoje: 68,7% das despesas com modalidade
  parseável têm documento (3.324/4.840). Dos 1.516 sem vínculo, investigados
  a fundo: 1.004 "adesão" + 512 dispensa/inexigibilidade/pregão/tomada
  (concentrados em 2022–2023) são gap real da fonte (confirmado ao vivo no
  site — zero registros desses tipos nesses anos na listagem oficial), não
  bug de linking. Não há mais matching a fazer sem inventar vínculo.
- [ ] **Monitoração recorrente de deep-links** — o portal devolve **403 a IPs
  de datacenter** (VM Oracle e runners do GitHub, confirmado 07/10/2026; os
  links abrem normalmente de rede residencial: 12/12). O check do
  daily-scheduler na VM dava falso 403 (19/09). Interim: tarefa agendada
  semanal na máquina do mantenedor (`scripts/check-portal-links.js`);
  `.github/workflows/portal-links.yml` é só manual. **Definir um modelo de
  observabilidade** que rode fora de datacenter (ex.: Worker/proxy residencial).

## Referência histórica — cache pós-crawler (17/09 e 08/10/2026)

Reconfirmação de 08/10 preservada em
[`docs/archive/CACHE_VM_2026-10-08.md`](docs/archive/CACHE_VM_2026-10-08.md),
com a correção do escopo de ISR: `/empenho/[id]` admite ISR, mas
`/credores/[cnpj]` lê `searchParams` e permanece dinâmica. Medições de outubro
não comprovam o desempenho atual; os aceites atuais estão em OP02/OP07.
O texto de 17/09 abaixo é contexto histórico.

Continuação do achado de 02/09 (PR #44, ISR em `/empenho/[id]` e
`/credores/[cnpj]`): em 17/09 achado que o **resto** das páginas públicas
(`/acervo`, `/legislacao`, `/transparencia`, etc.) tinha o mesmo problema
por uma causa diferente — `dynamic = 'force-dynamic'` zerava o
`next.revalidate` de todo fetch da rota, então o cache que já existia em
`lib/api.js` nunca funcionou. Corrigido via `unstable_cache` (PR #74).
Crawler confirmado ao vivo (rajada de 6+ req/6s em `/acervo`, sem
`Crawl-delay` no `robots.txt`).

- Sem task agendada desta vez (a de 04/09 expirou sem deixar resultado
  registrado aqui — sessões anteriores não persistem `ScheduleWakeup`/cron
  entre si). Checar manualmente em
  vercel.com/henriqueogs-projects/monitor-ritapolis/observability/edge-requests
  daqui a alguns dias, comparando com o volume de hoje.
- VM: swap estava sob pressão real hoje (thrashing confirmado via
  `vmstat`), causa dupla (schedulers concorrentes + crawler sem cache).
  Ambas corrigidas (PRs #73, #74) + `vm.swappiness=10` + timer semanal de
  restart. **Reconfirmar em alguns dias** que a pressão não voltou.

## ⏳ Em andamento — Campanha de resumos históricos + OCR da Câmara (07/10/2026)

Ver `docs/CAMPANHA_RESUMOS_HISTORICOS.md` (limites do provedor medidos, etapas,
monitoramento `campanha_*` em `/api/saude/pipeline`, rollback). Etapa 2 ativa
(200 docs/dia, 4 h). OCR local → JSON → `aplicar-ocr-exportado.js` na VM (casa
por `url_pdf`); Câmara: leis, portarias e atas aplicadas; restam indicações,
resoluções, requerimentos, leis complementares e Prefeitura (53 imagens).
Também em 07/10: diárias de show/som não contam mais como diária de servidor
(`finalidade-v3`), folha unifica Departamento→Secretaria (1:1), gates de
qualidade contam como revisão no health.

## ⏳ Pendente — Na Lupa: scheduler de promoção pausado

**07/10/2026:** processamento manual na VM em lotes de 20
(`descobertas:investigar --limite=20 --delay-ms=5000`); publicação automática
segue desligada, tudo vai para `revisao` (aprovação humana no admin). Mantenedor
avalia a fila antes de novos lotes e de religar os schedulers.

`DESCOBERTAS_SCHEDULER_ENABLED=false` desde jul/2026 (confirmado em
produção 17/09/2026). 211 candidatos parados em `estado_editorial=
'candidato'`, só 1 público (#57). O ciclo incremental do `ai-daily-
scheduler` continua gerando/atualizando candidatos, mas nunca promove —
isso exige o ciclo factual+investigação dedicado do `descobertas-
scheduler.js`. Retomar: rodar `descobertas:processar --force` com o
provider de IA fresco e confirmar estabilidade antes de religar o flag.

## Backlog menor (baixa prioridade, sem prazo)

- ~~`/temas` → virar filtro de `/licitacoes`; `/analises` redirecionar~~ —
  **item obsoleto, verificado e descartado em 17/09/2026**: a premissa
  ("páginas órfãs, fora da navegação") está errada. As duas estão
  ativamente linkadas em `NavLinks.js`, dentro do dropdown "Dinheiro
  público" (`temas`/`analises` como filhos) — comentário no código
  confirma que foram deliberadamente mantidas lá numa reorganização de nav
  posterior a esta nota. Não remover.
- Ver `DEVELOPMENT_PLAN.md` §6 (Roadmap) para o backlog completo — detecção
  de PDF-imagem (testes unitários, scheduler, UI admin), portal de
  transparência financeira, alertas públicos por e-mail/WhatsApp, etc.

---

## Como retomar

```bash
npm start              # API :3001 + frontend :3000
npm run setup-db        # 1x por clone/worktree: sem isso ~11 suites falham com "no such table: main.alertas"
npm test                # suíte completa; consultar contagem no resultado atual
```

Ordem de leitura pra retomar contexto: `QUICK_SUMMARY.md` → este arquivo →
`DEVELOPMENT_PLAN.md` (se precisar de histórico/arquitetura) →
`CLAUDE.md` (padrões, obrigatório antes de codar).

## Fase 3 (núcleo agnóstico) — passo 1: ente como configuração

- [x] `src/ente.js` (nome, UF, IBGE, CNPJs, órgãos; valida na carga) lê `MUNICIPIO_NOME`, `UF_MUNICIPIO`, `IBGE_CODE`, `CNPJ_PREFEITURA`, `CNPJ_CAMARA`; `frontend/lib/ente.js` espelha CNPJ da Prefeitura e IBGE para o frontend.
- [x] Literais trocados em: coletor do PNCP, exclusão de concentração, parsers de licitação, integração PNCP (UF), diagnóstico do PNCP, tela de credores e contexto da cidade.
- [x] Guarda `tests/ente-sem-literal.test.js`: CNPJ/UF/IBGE literal fora da configuração derruba o teste. Exceções justificadas: 2 regex de cabeçalho de PDF (`licitacao-resultados-itens.js`, `licitacao-produtos.js`) e um script histórico de fornecedores.
- [x] Passo 2: os 3 textos de IA que citavam a cidade (prompt do RAG, prompt e narrativa "sem anomalias" de `anomaly-narrative.js`) usam o ente via `src/ai/prompts/ente-texto.js`; `VERSAO_PROMPT` = `rag-resposta-v2`; `tests/ente-sem-literal.test.js` falha se `src/ai` voltar a citar o nome à mão. Eval real antes/depois (mesmo modelo): sem regressões.
- [x] Passo 3 (pontos centrais do frontend): `frontend/lib/ente.js` concentra nome, UF, marca, domínios e hosts das fontes; metadados de página (`page-metadata.js`), textos do layout (`site-metadata.js`), `brand.js`, `disclaimer.js` e `source-links.js` só leem dele. Textos idênticos com o ente padrão (testes dourados + caracterização do `source-links` antes/depois) e guarda em `tests/frontend-ente-central.test.js`. **Fora do escopo:** textos de página (~30 arquivos de títulos/SEO por tela), `CityContext`, `emendas`, `StatusColeta`, `EmpenhoSection`, `OrigemBadge`, CSP/`next.config.js`.
- [x] Repositório-modelo (ADR 0007): identidade do município em `municipios/<slug>/municipio.json`, escolhida por `MUNICIPIO`; `src/config.js` sem literais; `municipios/_exemplo/` para copiar.
- [x] Repositório-modelo, item 1: `docker compose up --build` sobe API + site com `municipios/_exemplo/` e 9 documentos fictícios (`npm run seed:exemplo`, `src/demo/`), sem coleta nem IA.
- [x] Repositório-modelo, item 2: `municipio.json` com marca e domínios; o frontend lê `frontend/lib/municipios.json` (`npm run municipio:frontend`) e escolhe por `NEXT_PUBLIC_MUNICIPIO`; `pncp:sincronizar:*` usam `--orgao` em vez de CNPJ.
- [ ] Próximos passos da Fase 3: textos de página do frontend via ente; contrato `Coletor`; parâmetros por porte (ver mapa genérico vs. Ritápolis, PR #169).
