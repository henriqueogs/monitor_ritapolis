#!/bin/bash
# Diagnóstico somente leitura da VM, para o workflow vm-diagnostico.yml.
#
# Executado direto do checkout da VM (command="bash /opt/monitor-ritapolis/
# scripts/vm-diagnostico.sh",restrict no authorized_keys): a chave só executa
# este script, e o deploy o mantém atualizado. A janela vem do cliente via SSH_ORIGINAL_COMMAND e é
# validada antes de qualquer comando.
#
# O repositório é PÚBLICO e os logs do Actions também: a saída é só resumo
# agregado e saneado (sem IPs v4/v6, URIs, chaves pf-, e-mails, CPF/CNPJ,
# tokens ou linhas brutas de log). Nada aqui altera a VM.
set -uo pipefail

APP_DIR=/opt/monitor-ritapolis
SERVICO=monitor-ritapolis
JANELA_MAX_S=86400
RE_MINUTO='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$'
TOP_MENSAGENS=8
TAMANHO_MENSAGEM=120
PROC_DIR=/proc
AMOSTRA_STEAL_S=5

falhar() { echo "$1" >&2; exit 2; }

# ── Janela ────────────────────────────────────────────────────────────────────
read -r -a ARGS <<< "${SSH_ORIGINAL_COMMAND:-}"
if [[ ${#ARGS[@]} -eq 0 ]]; then
  J_SINCE='-60min'
  J_UNTIL='now'
  LOG_SINCE="$(date -u -d '-60 min' +%Y-%m-%dT%H:%M)"
  LOG_UNTIL="$(date -u +%Y-%m-%dT%H:%M)"
elif [[ ${#ARGS[@]} -eq 2 && ${ARGS[0]} =~ $RE_MINUTO && ${ARGS[1]} =~ $RE_MINUTO ]]; then
  ini=$(date -u -d "${ARGS[0]/T/ }" +%s 2>/dev/null) || falhar 'janela invalida: data inexistente'
  fim=$(date -u -d "${ARGS[1]/T/ }" +%s 2>/dev/null) || falhar 'janela invalida: data inexistente'
  (( fim > ini )) || falhar 'janela invalida: fim deve ser depois do inicio'
  (( fim - ini <= JANELA_MAX_S )) || falhar 'janela invalida: maximo de 24h'
  J_SINCE="${ARGS[0]/T/ }"
  J_UNTIL="${ARGS[1]/T/ }"
  LOG_SINCE="${ARGS[0]}"
  LOG_UNTIL="${ARGS[1]}"
else
  falhar 'janela invalida: use "AAAA-MM-DDTHH:MM AAAA-MM-DDTHH:MM" (UTC) ou nada'
fi

# ── Saneamento (repositório público) ──────────────────────────────────────────
sanear() {
  # Ordem importa: segredos longos antes das regras de IP/números, senão uma
  # chave hex é fatiada e metade escapa.
  sed -E \
    -e 's/(nvapi|sk|gsk)[-_][A-Za-z0-9_-]+/[segredo]/g' \
    -e 's/AIza[A-Za-z0-9_-]+/[segredo]/g' \
    -e 's/[Bb]earer [A-Za-z0-9._~+\/=-]+/Bearer [segredo]/g' \
    -e 's/[Bb]asic [A-Za-z0-9+\/=]+/Basic [segredo]/g' \
    -e 's/(key|token|secret|senha|password)([=: ]+)[^ ,"]+/\1\2[segredo]/Ig' \
    -e 's/[A-Za-z0-9_+\/=-]{32,}/[segredo]/g' \
    -e 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/[email]/g' \
    -e 's#pf-[a-z0-9-]+#[pf]#g' \
    -e 's#(/[^/ "]+){2,}#[uri]#g' \
    -e 's/\[([0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}\](:[0-9]+)?/[ip]/g' \
    -e 's/([0-9A-Fa-f]{0,4}:){3,7}[0-9A-Fa-f]{0,4}/[ip]/g' \
    -e 's/[0-9]{1,3}(\.[0-9]{1,3}){3}/[ip]/g' \
    -e 's/[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}/[cpf]/g' \
    -e 's/[0-9]{2}\.[0-9]{3}\.[0-9]{3}\/[0-9]{4}-[0-9]{2}/[cnpj]/g' \
    -e 's/[0-9]{6,}/[n]/g' |
    cut -c1-"$TAMANHO_MENSAGEM"
}

top_mensagens() { sanear | sort | uniq -c | sort -rn | head -n "$TOP_MENSAGENS"; }

jctl() { TZ=UTC journalctl --since "$J_SINCE" --until "$J_UNTIL" --no-pager "$@" 2>/dev/null; }

echo "janela: $LOG_SINCE -> $LOG_UNTIL (UTC)"

# ── Deploy ────────────────────────────────────────────────────────────────────
echo '== deploy'
if grep -q 'deploy-lock-hash' "$APP_DIR/deploy.sh" 2>/dev/null; then
  echo 'deploy_sh_versao_nova: sim'
else
  echo 'deploy_sh_versao_nova: nao'
fi
if cmp -s "$APP_DIR/deploy.sh" "$APP_DIR/scripts/oracle-deploy.sh"; then
  echo 'deploy_sh_igual_ao_repo: sim'
else
  echo 'deploy_sh_igual_ao_repo: nao'
fi
marcador="$APP_DIR/node_modules/.deploy-lock-hash"
if [[ ! -f "$marcador" ]]; then
  echo 'marcador_lock: ausente'
elif [[ "$(cat "$marcador")" == "$(git -C "$APP_DIR" rev-parse HEAD:package-lock.json 2>/dev/null)" ]]; then
  echo 'marcador_lock: igual ao lockfile atual'
else
  echo 'marcador_lock: diferente do lockfile atual'
fi

# ── Serviço e máquina ─────────────────────────────────────────────────────────
echo '== systemd'
systemctl show "$SERVICO" -p NRestarts -p ActiveEnterTimestamp -p Restart -p RestartUSec 2>/dev/null
echo "restarts_agendados_na_janela: $(jctl -u "$SERVICO" | grep -c 'Scheduled restart')"
echo "saidas_do_processo_na_janela: $(jctl -u "$SERVICO" | grep -c 'Main process exited')"
echo '== maquina'
free -m 2>/dev/null
uptime 2>/dev/null
df -h / 2>/dev/null
echo "oom_kills_na_janela: $(jctl -k | grep -ciE 'out of memory|killed process')"

# ── Disco (achado 27/11/2026: 72% → 95% em dois dias e o backup parou) ─────────
# Só tamanhos em MB e nomes de pasta de primeiro nível; nenhum nome de arquivo.
# Sobra pending-* = cópia inteira do banco deixada por backup interrompido.
DATA_DIR="$APP_DIR/data"
SNAP_DIR="$DATA_DIR/snapshots-v1"
mb() { du -sm "$@" 2>/dev/null | awk '{s+=$1} END {print s+0}'; }
contar_mb() { # padrão de nome em SNAP_DIR → "N (M MB)"
  local arquivos
  mapfile -t arquivos < <(find "$SNAP_DIR" -maxdepth 1 -type f -regextype posix-extended -regex "$1" 2>/dev/null)
  if (( ${#arquivos[@]} == 0 )); then echo '0 (0 MB)'; return; fi
  echo "${#arquivos[@]} ($(mb "${arquivos[@]}") MB)"
}
echo '== disco'
echo "banco_mb: $(mb "$DATA_DIR"/ritapolis.db "$DATA_DIR"/ritapolis.db-wal)"
echo "backup_copias_confirmadas: $(contar_mb '.*/[0-9a-f]{64}\.db')"
echo "backup_sobras_pending: $(contar_mb '.*/pending-[^/]*')"
echo "data_subpastas: $(for d in "$DATA_DIR"/*/; do [[ -d $d ]] && printf '%s=%s ' "$(basename "$d")" "$(mb "$d")"; done | sanear)"
echo "app_mb: logs=$(mb "$APP_DIR/logs") node_modules=$(mb "$APP_DIR/node_modules") frontend=$(mb "$APP_DIR/frontend")"
echo "tmp_ocr: $(find /tmp -maxdepth 1 -name 'ocr-*' 2>/dev/null | wc -l) pastas ($(mb /tmp/ocr-*) MB)"
echo "journal: $(journalctl --disk-usage 2>/dev/null | grep -oE '[0-9.]+[KMGT]' | head -1)"

# ── CPU e rede: separa VM estrangulada (steal/pressão) de problema de rede ────
# Achado 23-27/10/2026: a Vercel perde conexão com a API em rajadas (ETIMEDOUT,
# "other side closed") sem erro no Caddy e sem restart. Steal alto = o host da
# Oracle tirou CPU da E2.1.Micro; retransmissões/drops altos = rede. Contadores
# do kernel são acumulados desde o boot (ver uptime); só números, nada de IP.
echo '== cpu e rede'
cpu_linha() { awk '$1 == "cpu" { print $2+$3+$4+$5+$6+$7+$8+$9, $9 }' "$PROC_DIR/stat"; }
pct() { awk -v p="$1" -v t="$2" 'BEGIN { printf "%.1f", (t > 0 ? 100 * p / t : 0) }'; }
# Nome de processo sem argumentos (IDs, caminhos): para node, só o nome do script .js.
nome_processo() {
  local dir="$1" comm arg
  comm=$(cat "$dir/comm" 2>/dev/null) || return 1
  if [[ "$comm" == node* ]]; then
    while IFS= read -r -d '' arg; do
      if [[ "$arg" == *.js ]]; then echo "node:${arg##*/}"; return 0; fi
    done < "$dir/cmdline"
  fi
  echo "$comm"
}
# "pid nome ticks inicio" (utime+stime: campos 14 e 15 do stat; starttime: campo 22, em ticks
# desde o boot; o comm entre parênteses pode ter espaço).
foto_processos() {
  local dir stat resto
  for dir in "$PROC_DIR"/[0-9]*; do
    stat=$(cat "$dir/stat" 2>/dev/null) || continue
    resto=${stat##*) }
    read -r -a campos <<< "$resto"
    printf '%s %s %s %s\n' "${dir##*/}" "$(nome_processo "$dir")" \
      $(( campos[11] + campos[12] )) "${campos[19]}"
  done
}
read -r total_1 steal_1 < <(cpu_linha)
foto_1=$(foto_processos)
inicio_amostra=$(date +%s.%N)
sleep "$AMOSTRA_STEAL_S"
read -r total_2 steal_2 < <(cpu_linha)
foto_2=$(foto_processos)
# Intervalo real entre as fotos (o sleep mais o tempo de ler /proc), divisor do % por processo.
duracao_amostra=$(awk -v a="$inicio_amostra" -v b="$(date +%s.%N)" 'BEGIN { print b - a }')
echo "cpu_steal_desde_boot_pct: $(pct "$steal_2" "$total_2")"
echo "cpu_steal_agora_pct: $(pct $((steal_2 - steal_1)) $((total_2 - total_1)))"
if [[ -r "$PROC_DIR/pressure/cpu" ]]; then
  echo "cpu_pressao: $(grep '^some' "$PROC_DIR/pressure/cpu" | cut -d' ' -f1-4)"
fi
# Linhas "Prefixo: nomes" seguidas de "Prefixo: valores" (formato de /proc/net/snmp e netstat).
contadores() {
  awk -v pre="$1:" '$1 == pre { if (!n) { for (i = 2; i <= NF; i++) nome[i] = $i; n = 1 }
    else { for (i = 2; i <= NF; i++) print nome[i] "=" $i } }' "$2"
}
valor() { printf '%s\n' "$1" | grep "^$2=" | cut -d= -f2; }
tcp=$(contadores Tcp "$PROC_DIR/net/snmp")
retrans=$(valor "$tcp" RetransSegs)
echo "tcp_desde_boot: retrans_segs=$retrans retrans_pct=$(pct "$retrans" "$(valor "$tcp" OutSegs)")" \
  "attempt_fails=$(valor "$tcp" AttemptFails) estab_resets=$(valor "$tcp" EstabResets)" \
  "out_rsts=$(valor "$tcp" OutRsts)"
ext=$(contadores TcpExt "$PROC_DIR/net/netstat")
echo "tcp_ext_desde_boot: listen_overflows=$(valor "$ext" ListenOverflows)" \
  "listen_drops=$(valor "$ext" ListenDrops) timeouts=$(valor "$ext" TCPTimeouts)" \
  "abort_on_timeout=$(valor "$ext" TCPAbortOnTimeout) syncookies_sent=$(valor "$ext" SyncookiesSent)"
# /proc/net/dev: depois de "iface:", campo 4 = drops recebidos, campo 12 = drops enviados.
awk -F: 'NR > 2 && $1 !~ /^ *lo$/ { split($2, c, " "); rx += c[4]; tx += c[12] }
  END { printf "interface_drops_desde_boot: rx=%d tx=%d\n", rx, tx }' "$PROC_DIR/net/dev"
# CPU por processo (agrupado pelo nome): % na mesma amostra do steal, média desde o início do
# processo (compara a API, reiniciada a cada deploy, com agentes ligados há meses) e CPU
# acumulada. Mostra quem disputa a vCPU quando o steal sobe.
TOP_PROCESSOS=8
uptime_s=$(cut -d' ' -f1 "$PROC_DIR/uptime")
awk -v hz="$(getconf CLK_TCK)" -v amostra="$duracao_amostra" -v uptime="$uptime_s" '
  NR == FNR { antes[$1] = $3; next }
  {
    qtd[$2]++; acum[$2] += $3
    if ($1 in antes) delta[$2] += $3 - antes[$1]
    idade = uptime - $4 / hz
    if (idade > idade_max[$2]) idade_max[$2] = idade
  }
  END {
    for (n in qtd) {
      pct = amostra > 0 ? 100 * delta[n] / (hz * amostra) : 0
      if (pct < 0) pct = 0
      media = idade_max[n] > 0 ? 100 * acum[n] / (hz * idade_max[n]) : 0
      printf "%012.3f %012.3f processo: %s cpu_amostra_pct=%.1f cpu_media_desde_inicio_pct=%.1f cpu_acumulada_s=%d qtd=%d\n",
        pct, media, n, pct, media, acum[n] / hz, qtd[n]
    }
  }' <(printf '%s\n' "$foto_1") <(printf '%s\n' "$foto_2") |
  sort -r | head -n "$TOP_PROCESSOS" | cut -d' ' -f3-
echo "travamentos_kernel_na_janela: $(jctl -k | grep -ciE 'soft lockup|hung_task|rcu.*stall|clocksource.*unstable')"
echo "kernel_rede_na_janela: $(jctl -k | grep -ciE 'nf_conntrack: table full|SYN flooding|link is down')"

# ── Caddy (só o campo msg; nunca IP de visitante nem URI) ─────────────────────
echo '== caddy'
caddy_erros=$(jctl -u caddy -o cat | grep -E '"level":"(error|fatal)"')
echo "caddy_erros_na_janela: $(printf '%s' "$caddy_erros" | grep -c .)"
printf '%s\n' "$caddy_erros" | grep -o '"msg":"[^"]*"' | sed -E 's/^"msg":"|"$//g' | top_mensagens

# ── Aplicação (logs/app.log: JSON do winston, ver src/logger.js) ──────────────
# Só os campos de topo level/message/timestamp; o meta (ip, path, chave...)
# nunca sai. JSON.parse em vez de grep para não pegar "message" aninhado.
# Avisos e erros levam a categoria do erro de IA (timeout, limite_provider...),
# calculada do meta erro/error pelo classificador do app; o texto do erro não sai.
echo '== app.log'
APP_LOG_FILTRO='
  const [ini, fim, appDir] = process.argv.slice(1);
  let classificar = null;
  try { ({ classifyAiError: classificar } = require(appDir + "/src/ai/classificar-erro-ia.js")); } catch {}
  const categoria = (r) => {
    const detalhe = r.erro ?? r.error;
    if (!detalhe) return "sem_detalhe";
    return classificar ? classificar(typeof detalhe === "string" ? detalhe : JSON.stringify(detalhe)) : "indisponivel";
  };
  // Assinatura segura do erro quando a categoria nao explica ("outro"): so
  // status HTTP, codigo em caixa alta e nome da excecao — nunca o texto do
  // erro, que pode trazer trecho de documento. Sem isso, 183 falhas em
  // 20/12/2026 apareceram como um unico "outro" sem causa distinguivel.
  const assinatura = (r) => {
    const detalhe = r.erro ?? r.error;
    const texto = typeof detalhe === "string" ? detalhe : JSON.stringify(detalhe || "");
    const partes = [];
    const http = texto.match(/\b([45]\d\d)\b/);
    if (http) partes.push("http_" + http[1]);
    const codigo = texto.match(/\b(E[A-Z]{3,}|[A-Z][A-Z0-9_]{4,})\b/);
    if (codigo) partes.push("codigo_" + codigo[1].toLowerCase());
    const nome = texto.match(/\b(SyntaxError|TypeError|RangeError|ReferenceError|AbortError)\b/);
    if (nome) partes.push(nome[1].toLowerCase());
    if (/status code \(no body\)/i.test(texto)) partes.push("sem_corpo");
    return partes.length ? " :: " + partes.join("+") : "";
  };
  const niveis = {}; const msgs = []; const etapas = [];
  // Fase do resumo IA (chunk, consolidacao, falha): so campos numericos e o id do documento.
  const numeros = (r) => Object.entries(r)
    .filter(([k, v]) => typeof v === "number" || k === "documentoId")
    .map(([k, v]) => k + "=" + (/caracter/i.test(k) ? Math.round(v / 1000) + "k" : v)).join(" ");
  for (const linha of require("fs").readFileSync(0, "utf8").split("\n")) {
    let r; try { r = JSON.parse(linha); } catch { continue; }
    const ts = String(r.timestamp || "").slice(0, 16);
    if (!ts || ts < ini || ts > fim) continue;
    niveis[r.level] = (niveis[r.level] || 0) + 1;
    if (typeof r.message === "string" && /resum|chunk|consolid/i.test(r.message)) {
      etapas.push(r.timestamp.slice(11, 19) + " " + r.message.replace(/\s+/g, " ") + " " + numeros(r));
    }
    if ((r.level === "error" || r.level === "warn") && typeof r.message === "string") {
      const cat = categoria(r);
      const kind = typeof r.kind === "string" ? " | " + r.kind : "";
      const sig = cat === "outro" ? assinatura(r) : "";
      msgs.push(cat + kind + " | " + r.message.replace(/\s+/g, " ") + sig);
    }
  }
  const resumo = Object.keys(niveis).sort().map((k) => k + "=" + niveis[k]).join(" ");
  console.log("app_log_por_nivel: " + (resumo || "nenhuma linha"));
  for (const m of msgs) console.log("MSG\t" + m);
  for (const e of etapas.slice(-25)) console.log("RES\t" + e);
'
saida_app=$(node -e "$APP_LOG_FILTRO" "$LOG_SINCE" "$LOG_UNTIL" "$APP_DIR" < "$APP_DIR/logs/app.log" 2>/dev/null) ||
  saida_app='app_log_por_nivel: indisponivel'
printf '%s\n' "$saida_app" | grep -v $'^MSG\t' | grep -v $'^RES\t'
printf '%s\n' "$saida_app" | grep $'^MSG\t' | cut -f2- | top_mensagens
echo '== resumo_ia (ultimas etapas na janela)'
printf '%s\n' "$saida_app" | grep $'^RES\t' | cut -f2- | sanear || true

# ── Falhas "outro" atuais na fila (banco em modo somente leitura) ─────────────
# Só etapa, assinatura segura, dia e contagem (src/pipeline/falhas-outro-resumo.js);
# o texto do erro nunca sai. Diz se a falha é o 400 sem corpo exato que a retomada
# modelo_indisponivel_legado exige, sem precisar do banco da VM em mãos.
echo '== falhas_outro_atuais'
FALHAS_FILTRO='
  const [dbPath, appDir] = process.argv.slice(1);
  const { DatabaseSync } = require("node:sqlite");
  const { resumirFalhasOutro } = require(appDir + "/src/pipeline/falhas-outro-resumo.js");
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const linhas = resumirFalhasOutro(db);
  db.close();
  console.log("falhas_outro_atuais: " + linhas.reduce((t, l) => t + l.total, 0));
  for (const l of linhas) {
    console.log(l.total + " " + l.kind + " | " + l.assinatura + " | " + l.dia + " | ja_retomada=" + l.ja_retomada);
  }
'
node -e "$FALHAS_FILTRO" "$DATA_DIR/ritapolis.db" "$APP_DIR" 2>/dev/null ||
  echo 'falhas_outro_atuais: indisponivel'

# Seções sem ocorrência (grep sem match) não são falha do diagnóstico.
exit 0
