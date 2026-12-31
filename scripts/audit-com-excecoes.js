'use strict';
// CI: `npm audit --omit=dev` com as exceções de audit-excecoes.json (cada uma com data de
// revisão). Falha com alerta high/critical fora da lista ou com exceção vencida.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { avaliarAudit } = require('../src/utils/audit-excecoes');

const RAIZ = path.resolve(__dirname, '..');
const excecoes = JSON.parse(fs.readFileSync(path.join(RAIZ, 'audit-excecoes.json'), 'utf8'));
const audit = spawnSync('npm', ['audit', '--omit=dev', '--json'], { cwd: RAIZ, encoding: 'utf8' });
const relatorio = JSON.parse(audit.stdout || '{}');
// Sem relatório (registro fora do ar, npm quebrado) não é "sem alerta": falha fechado.
if (!relatorio.vulnerabilities) {
  process.stderr.write(`audit: relatorio indisponivel (npm audit saiu com ${audit.status})\n`);
  process.exit(1);
}
const r = avaliarAudit(relatorio, excecoes);

process.stdout.write(`audit: ignorados_por_excecao=${r.ignorados.join(',') || '-'}\n`);
if (r.vencidas.length) { process.stderr.write(`audit: excecoes vencidas=${r.vencidas.join(',')}\n`); }
if (!r.ok) {
  process.stderr.write(`audit: alertas high/critical sem excecao=${r.bloqueantes.join(',')}\n`);
  process.exit(1);
}
