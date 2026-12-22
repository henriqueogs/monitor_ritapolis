#!/bin/bash
# Retomada de tarefas falhadas do pipeline, para o workflow vm-retomar-falhas.yml.
#
# Executado direto do checkout da VM (command="bash /opt/monitor-ritapolis/
# scripts/vm-retomar-falhas.sh",restrict no authorized_keys): a chave só
# executa este script, e o deploy o mantém atualizado. Os argumentos vêm do
# cliente via SSH_ORIGINAL_COMMAND e são validados antes de qualquer comando:
# categoria numa lista fechada, modo previa|aplicar e teto de tarefas.
# O motivo da retomada é fixo aqui — texto livre do cliente nunca entra.
#
# A retomada em si é scripts/recover-failed-jobs.js --retomar=<categoria>,
# com as travas de sempre (fonte validada, backup/guard, uma retomada por
# tarefa, lotes de 10). Sem "aplicar", é só prévia e nada muda na VM.
# O repositório é PÚBLICO e os logs do Actions também: a saída do script de
# recuperação é só contagens e IDs de tarefas, sem texto de erro.
set -uo pipefail

APP_DIR="${APP_DIR:-/opt/monitor-ritapolis}"
NODE_BIN="${NODE_BIN:-node}"
MAX_TETO=50
MOTIVO='Retomada via workflow apos falha transitoria do provedor de IA'

falhar() { echo "$1" >&2; exit 2; }

read -r -a ARGS <<< "${SSH_ORIGINAL_COMMAND:-}"
[[ ${#ARGS[@]} -eq 3 ]] || falhar 'uso: "<categoria> <previa|aplicar> <max>"'
CATEGORIA="${ARGS[0]}"
MODO="${ARGS[1]}"
MAX="${ARGS[2]}"

case "$CATEGORIA" in
  modelo_indisponivel|modelo_indisponivel_legado|provider_erro|contrato_rejeitado|revisao_fonte) ;;
  *) falhar 'categoria invalida' ;;
esac
case "$MODO" in
  previa|aplicar) ;;
  *) falhar 'modo invalido: use previa ou aplicar' ;;
esac
[[ "$MAX" =~ ^[0-9]+$ ]] || falhar 'max invalido: inteiro'
(( MAX >= 1 && MAX <= MAX_TETO )) || falhar "max invalido: entre 1 e $MAX_TETO"

echo "retomada: categoria=$CATEGORIA modo=$MODO max=$MAX"
cd "$APP_DIR" || falhar 'app dir inacessivel'
if [[ "$MODO" == aplicar ]]; then
  exec "$NODE_BIN" scripts/recover-failed-jobs.js \
    "--retomar=$CATEGORIA" "--reason=$MOTIVO" "--max=$MAX" --apply
else
  exec "$NODE_BIN" scripts/recover-failed-jobs.js \
    "--retomar=$CATEGORIA" "--reason=$MOTIVO" "--max=$MAX"
fi
