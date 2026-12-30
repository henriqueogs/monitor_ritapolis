# Deploy

Arquitetura atual (migrado do Render em 28/08/2026 — estourou banda grátis):

- **API** (Node/Express + SQLite): VM Oracle Cloud Always Free (`VM.Standard.E2.1.Micro`,
  região `sa-saopaulo-1`), systemd (`monitor-ritapolis.service`), Caddy na frente
  fazendo TLS automático (Let's Encrypt) em `api.ritapolis.com`.
- **Frontend** (Next.js): Vercel, conectado ao GitHub, deploy automático.
- **Banco**: SQLite replicado continuamente pro Cloudflare R2 via litestream
  (`litestream.yml`, `scripts/render-start.js` — nome antigo, mas genérico:
  restaura do R2 se o banco não existir localmente, depois roda `litestream replicate`).
  A sincronização incremental permanece em 30s, mas a compactação L1 foi
  espaçada para 5min (L2 1h, L3 24h) e a checagem de retenção do L0 para 1min;
  isso reduz operações Classe A sem desativar a retenção remota.
- **Preview de PDF oficial**: Worker Cloudflare (`infrastructure/production-heartbeat`),
  não passa pela API — evita consumir egress do host da API.
- **Borda/CDN**: Cloudflare (DNS, proxy do domínio).

## Deploy automático

Todo merge em `master` dispara os dois lados sozinho — ver `.github/workflows/deploy-backend.yml`.

- **Backend**: o workflow conecta via SSH numa chave restrita por
  `forced-command` (só executa `/opt/monitor-ritapolis/deploy.sh` na VM —
  `git fetch && reset --hard && npm ci --omit=dev && systemctl restart`,
  nada além disso mesmo que a chave vaze). `sudoers` com `NOPASSWD` escopado
  só pro restart desse serviço específico.
- **Frontend**: Vercel reage ao push via GitHub App. `rootDirectory` do
  projeto Vercel está setado pra `frontend` (o app não fica na raiz do repo).
  `productionBranch` é `master`.

Ignora mudanças só em `frontend/**` ou `*.md` (não redeploya o backend à toa).

### Janela de 502 durante o deploy do backend

O deploy para a API, atualiza o código e reinicia. Nesse intervalo, o Caddy
responde 502: em 15/10/2026 cada merge gerou dezenas de 502 na Vercel. Duas
medidas reduzem isso:

- `scripts/oracle-deploy.sh` pula o `npm ci` quando o `package-lock.json`
  do deploy é o mesmo já instalado. O hash vai em
  `node_modules/.deploy-lock-hash` e só é gravado depois de um `npm ci` bem
  sucedido, então uma instalação que falhou é refeita no deploy seguinte.
- O frontend (`frontend/lib/fetch-retry.js`) repete uma vez, após 2 s, as
  leituras GET que recebem 502/503/504. Falha de rede (`fetch failed`: socket
  keep-alive morto depois que a função da Vercel ficou congelada) tem até 3
  tentativas.

**Instalação manual:** o `/opt/monitor-ritapolis/deploy.sh` da VM é uma
cópia (ver `docs/DEPLOY_FILA_SEGURA_2026-10-01.md`). Mudanças em
`scripts/oracle-deploy.sh` só valem depois de instaladas:

```bash
cd /opt/monitor-ritapolis && git pull
sudo install -m 755 scripts/oracle-deploy.sh /opt/monitor-ritapolis/deploy.sh
```

O primeiro deploy depois disso ainda roda `npm ci`, porque o hash ainda não
existe. Os seguintes só reinstalam quando o lockfile mudar.

## Verificação de capacidade da VM

A VM roda em `VM.Standard.E2.1.Micro` (1 OCPU/1GB) — o shape maior
(`A1.Flex`, 2 OCPU/12GB) deu "Out of host capacity" na região quando
tentamos a primeira vez (gargalo real do Always Free, não erro de
config). Migrar de novo só vale a pena se a VM atual estiver realmente
apertada.

`.github/workflows/vm-capacity-check.yml` roda diariamente, lê memória/
disco/swap/carga da VM via SSH restrita (só executa
`/opt/monitor-ritapolis/report-capacity.sh`, leitura, nada muda) e falha
alto quando memória ou disco passam de 85%, ou quando o swap em uso passa
de 500MB **e** a memória disponível (`available` do `free -m`) está abaixo
de 150MB (`src/storage/vm-capacity-monitor.js`). Achado ao vivo 10/09/2026:
swap fica "estacionado" por dias após um pico passado — o Linux só libera
quando precisa, não é sinal de pressão sozinho; exigir memória disponível
curta junto evita alarme falso.

Se o alerta disparar: **primeiro** checar se a Oracle tem capacidade
A1.Flex disponível agora (`oci compute instance launch --shape
VM.Standard.A1.Flex ...` — se der "Out of host capacity", não tem, tenta
de novo depois; capacidade flutua ao longo do dia). Só migrar de verdade
se a VM atual estiver sob pressão **e** a capacidade existir — nunca migrar
só porque "seria melhor", isso já causou um retrabalho na primeira tentativa.

## Diagnóstico da VM sob demanda

`.github/workflows/vm-diagnostico.yml` é disparado manualmente (Actions → "VM
diagnóstico" → Run workflow). Recebe uma janela opcional em UTC (`inicio` e
`fim` no formato `AAAA-MM-DDTHH:MM`, até 24h; sem janela, usa a última hora)
e devolve só leitura:

- se o `deploy.sh` instalado é a versão nova e se o marcador do lockfile bate;
- `NRestarts`, restarts e saídas do serviço na janela;
- `free -m`, carga, disco e kills por falta de memória (OOM) do kernel;
- CPU roubada pelo host (`steal`, desde o boot e numa amostra de 5 s), pressão
  de CPU (`/proc/pressure/cpu`), contadores TCP (retransmissões, resets,
  overflow da fila de conexões) e drops da interface, além de travamentos do
  kernel e avisos de rede na janela. Separa VM estrangulada de problema de rede
  quando a Vercel perde conexão com a API sem erro no Caddy;
- CPU por processo na mesma amostra do `steal` e CPU acumulada, agrupadas pelo
  nome (para `node`, só o nome do script: `node:pipeline-worker.js`), sem
  argumentos nem caminhos. Mostra quem disputa a vCPU quando o `steal` sobe;
- erros do Caddy (só o campo `msg`) e do `logs/app.log` (JSON do winston:
  contagem por nível e principais mensagens de erro/aviso, sem o meta). Cada
  mensagem vem com a categoria do erro de IA (`timeout`, `limite_provider`,
  `rede`, `modelo_indisponivel`…), calculada por `src/ai/classificar-erro-ia.js`
  a partir do meta `erro`/`error`; o texto do erro não sai. Estouro do rate
  limit da API aparece como `Rate limit excedido (<classe>)`, uma linha por
  janela estourada. `sem_detalhe` =
  linha sem esse meta; `indisponivel` = checkout da VM ainda sem o classificador.

A chave executa direto `scripts/vm-diagnostico.sh` do checkout da VM (desde
28/10/2026; antes era uma cópia em `report-diagnostico.sh`). Cada deploy do
backend atualiza o script junto com o código: não há passo de reinstalação.
Isso dá à chave o mesmo nível de confiança que a VM já dá ao repositório (o
deploy roda o código do `master` como serviço); continua sendo só leitura.

**O repositório é público e o log do Actions também.** Por isso o script
(`scripts/vm-diagnostico.sh`) nunca imprime linhas brutas de log nem o meta
(ip, path, chave) do winston, e mascara IPs v4/v6, URIs, chaves `pf-`,
e-mails, CPF/CNPJ, números longos, tokens e Basic/Bearer.

A chave SSH dele (`ORACLE_DIAG_SSH_KEY`) só executa esse script e não altera
nada na VM. Instalação, uma vez:

```bash
# 1. Na sua máquina: gerar o par (sem senha, uso exclusivo do workflow)
ssh-keygen -t ed25519 -N '' -C 'monitor-ritapolis-diagnostico' -f ~/.ssh/monitor-ritapolis-diag

# 2. Ainda na sua máquina: autorizar a chave só para o script do checkout
#    (bash na frente: o arquivo não é executável no git)
PUB=$(cat ~/.ssh/monitor-ritapolis-diag.pub)
ssh -i ~/.ssh/monitor-ritapolis-oracle ubuntu@<IP-da-VM> \
  "echo 'command=\"bash /opt/monitor-ritapolis/scripts/vm-diagnostico.sh\",restrict $PUB' >> ~/.ssh/authorized_keys"

# 3. Conteúdo para o secret ORACLE_DIAG_SSH_KEY (chave privada)
cat ~/.ssh/monitor-ritapolis-diag
```

No GitHub (Settings → Secrets and variables → Actions → New repository
secret), crie `ORACLE_DIAG_SSH_KEY` com o conteúdo da chave **privada**.
`ORACLE_DEPLOY_HOST` já existe e é reaproveitado.

`journalctl` precisa que o usuário `ubuntu` esteja no grupo `adm` ou
`systemd-journal` (padrão no Ubuntu da Oracle). Sem isso, as contagens do
systemd, do kernel e do Caddy saem zeradas.

## Retomada de falhas do pipeline (workflow manual)

`.github/workflows/vm-retomar-falhas.yml` retoma em lote as tarefas falhadas
de uma categoria de erro (`modelo_indisponivel`, `modelo_indisponivel_legado`,
`provider_erro`, `contrato_rejeitado`, `revisao_fonte`), via
`scripts/vm-retomar-falhas.sh` do
checkout da VM, que valida categoria/modo/teto (máx. 50 por execução) e chama
`scripts/recover-failed-jobs.js --retomar=<categoria>` com as travas de sempre
(fonte validada, backup/guard, uma retomada por tarefa). O padrão do workflow
é **prévia**; só muda a VM com "aplicar" marcado. A saída é só contagens e IDs.
`modelo_indisponivel_legado` é só para as falhas da degradação de
19-20/12/2026 gravadas como `400 status code (no body)` (a SDK escondeu o
corpo do erro): casa essa assinatura exata, só em falhas terminadas antes de
21/12/2026. Rode a prévia dela antes de aplicar. Quem foi retomado ainda
durante a degradação (retomada anterior a 21/12) e falhou de novo do mesmo
jeito ganha uma segunda retomada nesta categoria, registrada em
`manual_recovery_legado:<id>`; depois dela, nenhuma outra.

A chave é separada da do diagnóstico, porque esta escreve na fila.
Instalação, uma vez:

```bash
ssh-keygen -t ed25519 -N '' -C 'monitor-ritapolis-retomada' -f ~/.ssh/monitor-ritapolis-retomada
PUB=$(cat ~/.ssh/monitor-ritapolis-retomada.pub)
ssh -i ~/.ssh/monitor-ritapolis-oracle ubuntu@<IP-da-VM> \
  "echo 'command=\"bash /opt/monitor-ritapolis/scripts/vm-retomar-falhas.sh\",restrict $PUB' >> ~/.ssh/authorized_keys"
cat ~/.ssh/monitor-ritapolis-retomada
```

Crie o secret `ORACLE_RETOMADA_SSH_KEY` com a chave **privada**.
`ORACLE_DEPLOY_HOST` é reaproveitado.

## Saúde do pipeline de IA

`GET /api/saude/pipeline` (público: só contagens e categoria do erro) diz se a
IA está resumindo: último resumo ok, último erro classificado
(`modelo_indisponivel`, `credencial`, `limite_provider`, `timeout`…), último
ciclo do scheduler e quantos documentos dos últimos 30 dias estão sem resumo.
`.github/workflows/pipeline-health.yml` consulta a cada seis horas (00:30, 06:30,
12:30 e 18:30 UTC; horários efetivos dependem da fila do Actions) e **falha**
— o GitHub avisa por e-mail — quando o status é `alerta` (nenhum resumo ok há
24h com pendentes, maioria dos recentes sem resumo, ou scheduler desligado).

Os totais de falhas consideram todas as tarefas ainda não substituídas por uma
tentativa mais nova, por entidade e etapa. Os dez detalhes recentes são uma
amostra; `failure_counts` informa os totais por categoria.

Se o motivo for `modelo_indisponivel`: o catálogo NVIDIA aposentou o modelo;
trocar `NVIDIA_MODEL` no `.env` da VM (ver comentário em `src/config.js`) e
reiniciar o serviço. Antes de trocar, confirme que a chave da VM tem acesso ao modelo
(uma chamada de poucos tokens; `/v1/models` lista modelos sem acesso e devolve 404 na hora de usar) e rode
um resumo real: `.github/workflows/pipeline-health.yml` e `scripts/ai-test.js` ajudam. Histórico das
trocas e dos candidatos testados: comentário de `nvidiaModel` em `src/config.js`.

### Arquivo grande demais para a coleta

A coleta não baixa arquivo acima de 50 MB (`maxContentLength`) e o registra em
`pipeline_file_limits` (revisão automática a cada 30 dias). Isso não é alerta: o endpoint de saúde
traz o aviso `arquivos_grandes_processar_localmente` e a lista `arquivos_grandes` (URL e data de
revisão), e o workflow "Pipeline health (IA)" imprime `arquivo_grande url=...`. O processamento é
local, e o resultado sobe por `url_pdf`:

```bash
# 1. Na sua máquina: baixe o arquivo (navegador/curl) e rode o OCR página a página (retomável).
node scripts/ocr-pdf-grande.js --arquivo=arquivo.pdf --url-pdf=<URL do aviso> --exportar=arquivo.json
# 2. Envie o JSON para a VM e aplique (só documentos com a mesma url_pdf, status imagem/erro_pdf e sem texto):
scp arquivo.json oracle-vm:/tmp/
ssh oracle-vm "cd /opt/monitor-ritapolis && node scripts/aplicar-ocr-exportado.js /tmp/arquivo.json"          # dry-run
ssh oracle-vm "cd /opt/monitor-ritapolis && node scripts/aplicar-ocr-exportado.js /tmp/arquivo.json --apply"
```

Depois de aplicado, apague o JSON de `/tmp`. O `--apply` também apaga o registro da URL em
`pipeline_file_limits`, e o arquivo sai do aviso `arquivos_grandes_processar_localmente`.

## Disjuntor de uso do R2

`.github/workflows/r2-usage-guard.yml` roda de hora em hora, verifica a
franquia gratuita do R2 (`scripts/check-r2-usage.js`) e, se estourar, para o
serviço na VM preventivamente via outra chave SSH restrita (só executa
`/opt/monitor-ritapolis/circuit-breaker-stop.sh` — `systemctl stop`, nada mais).
Reativar depois é manual: `ssh ubuntu@<IP> "sudo systemctl start monitor-ritapolis"`.

## Guard do R2 pela VM

O relatório `data/r2-guard.json` pausa as escritas do pipeline quando fica velho (`guard_stale`,
tolerância de 36 h). O workflow `r2-usage-guard.yml` o atualiza por SSH, mas o cron do GitHub
chegou a atrasar 15 h (01/12/2026). Para não depender dele, a VM também se atualiza (timer
horário, mesma validação do receptor: idade <= 1 h e só os campos esperados):

```bash
# 1. Token do Cloudflare com a permissão "Account Analytics: Read" (My Profile > API Tokens).
#    Acrescente ao .env da VM (CLOUDFLARE_ACCOUNT_ID e R2_BUCKET já estão lá):
#    CLOUDFLARE_API_TOKEN=...
# 2. Instale os units (uma vez):
sudo install -m 644 deploy/systemd/r2-guard-refresh.service deploy/systemd/r2-guard-refresh.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now r2-guard-refresh.timer
# 3. Teste:
sudo systemctl start r2-guard-refresh.service && ls -l /opt/monitor-ritapolis/data/r2-guard.json
```

O workflow continua como segunda fonte. Se a atualização pela VM falhar, o relatório envelhece e o
pipeline pausa só depois de 36 h (`journalctl -u r2-guard-refresh`).

## Deploy manual (se o automático falhar)

```bash
ssh -i ~/.ssh/monitor-ritapolis-oracle ubuntu@<IP-da-VM>
cd /opt/monitor-ritapolis
git pull
npm ci --omit=dev
sudo systemctl restart monitor-ritapolis
sudo systemctl status monitor-ritapolis
```

Logs: `/opt/monitor-ritapolis/logs/service.log` (aplicação) e
`sudo journalctl -u caddy` (TLS/proxy).

## Reinício automático da API

A unit `monitor-ritapolis.service` só existe na VM, mas a política de restart
é versionada como drop-in em
`deploy/systemd/monitor-ritapolis.service.d/restart.conf` (`Restart=always`,
`RestartSec=10`, sem limite de tentativas). Motivo: em 28/09/2026 o processo
caiu ~15:33 UTC e a API ficou ~10h respondendo 502 até um restart manual.

`systemctl stop` (deploy e disjuntor do R2) não dispara o restart — o systemd
só reinicia saídas que não foram pedidas por ele.

A chave de deploy só roda `deploy.sh`, então a instalação é manual, uma vez
(e de novo só se o arquivo mudar):

```bash
ssh -i ~/.ssh/monitor-ritapolis-oracle ubuntu@<IP-da-VM>
cd /opt/monitor-ritapolis && git pull
sudo install -D -m 644 deploy/systemd/monitor-ritapolis.service.d/restart.conf \
  /etc/systemd/system/monitor-ritapolis.service.d/restart.conf
sudo systemctl daemon-reload
systemctl show monitor-ritapolis -p Restart -p RestartUSec   # Restart=always, RestartUSec=10s
```

Não precisa reiniciar o serviço: `daemon-reload` já aplica a política ao
processo em execução. Para ver se houve restarts automáticos:
`systemctl show monitor-ritapolis -p NRestarts` e
`journalctl -u monitor-ritapolis | grep -i "scheduled restart"`.

## Variáveis de ambiente da API (`/opt/monitor-ritapolis/.env` na VM)

Não versionado — segredos ficam só na VM. Ver `.env.example` na raiz do
repo pra lista de chaves; os segredos reais (R2, NVIDIA, tokens admin) vêm
de onde já estavam configurados antes da migração — nenhum rotacionado
na migração em si.

## Frontend (Vercel)

`NEXT_PUBLIC_API_URL=https://api.ritapolis.com/api` — configurado como
variável de ambiente de produção no projeto Vercel, não no repo.

`FRONTEND_SSR_TOKEN` — segredo compartilhado (≥ 32 caracteres, ex.:
`openssl rand -hex 32`), o **mesmo valor** na Vercel (produção, sem
`NEXT_PUBLIC_`) e no `.env` da API na VM. Com ele, as leituras públicas que o
frontend faz no servidor usam a cota `RATE_LIMIT_FRONTENDSSR` (padrão 3000 por
15 min, somando todos os IPs da Vercel) em vez da cota por IP de
`RATE_LIMIT_PUBLICREAD`, que as funções da Vercel dividiam e estourava em
varredura de robô (429 em `/credores`, 10/11). Sem o segredo, tudo segue como
antes. Depois de configurar, é preciso redeploy na Vercel e reiniciar a API.

`/api` é o prefixo das rotas, não uma página ou endpoint de diagnóstico.
Para verificar saúde, use
[`/api/saude/pipeline`](https://api.ritapolis.com/api/saude/pipeline).
