'use strict';

// Categoria de uma falha de IA a partir da mensagem do erro. Puro e sem
// dependências: também é carregado pelo diagnóstico da VM
// (scripts/vm-diagnostico.sh), que roda fora do app e não pode ler config/.env.

function classifyAiError(error) {
  const message = String(error || '');
  if (!message) {
    return 'sem_erro';
  }
  if (
    /maxContentLength|maxBodyLength|excede o limite|limite de disco|limite seguro|limite de texto|limite de .* caracteres/i.test(
      message
    )
  ) {
    return 'limite_tamanho';
  }
  if (
    /exige revisao|cobertura incompleta|nao consta na citacao|fonte mudou|checkpoint .* invalido|texto_baixa_qualidade_ocr|ausencia de tabela contradiz|documento sem arquivo oficial/i.test(
      message
    )
  ) {
    return 'revisao_fonte';
  }
  // Catálogo NVIDIA NIM aposenta modelos gratuitos sem aviso (410 "end of
  // life" ou 404 do modelo) — já derrubou o resumo 2x (ver config.nvidiaModel).
  // A função hospedada também pode ficar indisponível sem aposentar o modelo:
  // em 19-20/12/2026 o nemotron-3-ultra respondeu HTTP 400 "DEGRADED function
  // cannot be invoked" (antes 503 "no JetStream ack"), e a SDK esconde o corpo
  // atrás de "400 status code (no body)" — sem estes padrões tudo caía em
  // "outro" e o alerta de saúde não dizia que era o modelo. O 404 da NVIDIA
  // vem como "Function '<id>': Not found for account", sem a palavra "model".
  if (
    /\b410\b|end of life|degraded function cannot be invoked|no jetstream ack|function[^\n]{0,120}not found for account|model[^\n]{0,80}not found|not found[^\n]{0,40}model/i.test(
      message
    )
  ) {
    return 'modelo_indisponivel';
  }
  if (/timeout|timed out/i.test(message)) {
    return 'timeout';
  }
  if (/429|rate limit|too many requests/i.test(message)) {
    return 'limite_provider';
  }
  // Contrato estrito (validateItensProcessoStrict) rejeita de propósito a saída
  // incompleta da IA; o ZodError chega como lista JSON de issues.
  if (/^\s*\[\s*\{[\s\S]*"code"\s*:[\s\S]*"path"\s*:/.test(message)) {
    return 'contrato_rejeitado';
  }
  if (/contrato|zod|\binvalid\b|\bexpected\b|\brequired\b/i.test(message)) {
    return 'contrato_invalido';
  }
  // The public PNCP endpoint has no AI credential. Keep its access refusal
  // actionable without directing the operator to rotate an unrelated API key.
  if (/\bPNCP HTTP 403\b/i.test(message)) {
    return 'fonte_bloqueada';
  }
  if (/api key|api_key nao configurada|unauthorized|401|403/i.test(message)) {
    return 'credencial';
  }
  if (/network|fetch|connect|econn|enotfound|eai_again/i.test(message)) {
    return 'rede';
  }
  // 21/12/2026: depois da troca de modelo, as falhas restantes seguiam em
  // "outro" e o diagnóstico não distinguia provedor fora do ar de resposta
  // ilegível. 5xx do provedor (a SDK esconde o corpo: "503 status code
  // (no body)") é transitório e pede espera; resposta que não parseia pede
  // olhar o contrato/prompt, não a infraestrutura.
  // "400 status code (no body)": a NVIDIA respondeu 400 sem explicar o motivo.
  // Foi assim que o DEGRADED de 19-20/12/2026 chegou (a SDK esconde o corpo) e
  // 94 tarefas ficaram em "outro", sem retomada. Um 400 com texto continua
  // fora daqui; a trava de uma retomada por tarefa limita um 400 legítimo.
  if (
    /\b50[234]\b|bad gateway|service unavailable|gateway timeout|internal server error|\b400 status code \(no body\)/i.test(
      message
    )
  ) {
    return 'provider_erro';
  }
  if (
    /unexpected token|unexpected end of json|json.*parse|parse.*json|empty response|resposta vazia|no choices|choices.*empty/i.test(
      message
    )
  ) {
    return 'resposta_invalida';
  }
  if (/chunks/i.test(message)) {
    return 'limite_tamanho';
  }
  return 'outro';
}

module.exports = { classifyAiError };
