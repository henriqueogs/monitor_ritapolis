'use strict';

// Resumo somente leitura das falhas atuais que o classificador deixa em "outro", para o
// diagnóstico da VM (repositório e logs do Actions são públicos). Sai só etapa, assinatura
// segura, dia e contagem: nunca o texto do erro, que pode trazer trecho de documento.
// 30/12/2026: o alerta das 94 falhas de 20/12 sumiu por idade, mas 89 "outro" seguiam sem
// retomada e só o banco da VM dizia qual texto exato elas tinham.

const { classifyAiError } = require('../ai/classificar-erro-ia');

const CATEGORIA_OUTRO = 'outro';
const TEXTO_400_SEM_CORPO = '400 status code (no body)';
const TAMANHO_DIA = 10;

// Mesmas partes da assinatura de scripts/vm-diagnostico.sh, mais "texto_exato" quando o erro é
// só o 400 sem corpo (o que a categoria modelo_indisponivel_legado exige).
function assinaturaSegura(erro) {
  const texto = String(erro || '');
  const partes = [];
  // Status só no começo ou junto de "HTTP"/"status code": três dígitos soltos podem ser de CPF.
  const http = texto.match(/^\s*([45]\d\d)\b|\bHTTP\s*([45]\d\d)\b|\b([45]\d\d) status code\b/i);
  if (http) { partes.push(`http_${http[1] || http[2] || http[3]}`); }
  const codigo = texto.match(/\b(E[A-Z]{3,}|[A-Z][A-Z0-9_]{4,})\b/);
  if (codigo) { partes.push(`codigo_${codigo[1].toLowerCase()}`); }
  const nome = texto.match(/\b(SyntaxError|TypeError|RangeError|ReferenceError|AbortError)\b/);
  if (nome) { partes.push(nome[1].toLowerCase()); }
  if (/status code \(no body\)/i.test(texto)) { partes.push('sem_corpo'); }
  if (texto.trim() === TEXTO_400_SEM_CORPO) { partes.push('texto_exato'); }
  return partes.length ? partes.join('+') : 'sem_assinatura';
}

// Mesmo critério de "atual" de failure-counts.js: sem tarefa mais nova da mesma etapa/entidade.
function resumirFalhasOutro(db) {
  const rows = db.prepare(`SELECT p.kind, p.error, substr(p.finished_at,1,${TAMANHO_DIA}) AS dia,
      EXISTS (SELECT 1 FROM pipeline_meta m WHERE m.key = 'manual_recovery:' || p.id) AS ja_retomada
    FROM pipeline_jobs p WHERE p.status = 'failed' AND NOT EXISTS (
      SELECT 1 FROM pipeline_jobs newer WHERE newer.kind = p.kind AND newer.entity = p.entity
        AND newer.id > p.id AND newer.status IN ('pending','running','ok','failed'))`).all();
  const grupos = new Map();
  for (const row of rows) {
    if (classifyAiError(row.error) !== CATEGORIA_OUTRO) { continue; }
    const linha = { kind: row.kind, assinatura: assinaturaSegura(row.error), dia: row.dia || 'sem_data',
      ja_retomada: row.ja_retomada };
    const chave = JSON.stringify(linha);
    const atual = grupos.get(chave) || { ...linha, total: 0 };
    atual.total += 1;
    grupos.set(chave, atual);
  }
  return [...grupos.values()].sort((a, b) => b.total - a.total || a.kind.localeCompare(b.kind));
}

module.exports = { assinaturaSegura, resumirFalhasOutro };
