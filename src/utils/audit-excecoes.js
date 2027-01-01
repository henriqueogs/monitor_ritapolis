'use strict';

// Avalia o `npm audit --json` contra uma lista curta de exceções com data de revisão.
// Só alertas high/critical bloqueiam, como o `--audit-level=high` que isto substitui no CI.
// Exceção vencida volta a bloquear: ninguém esquece um alerta ignorado.

const SEVERIDADES_BLOQUEANTES = new Set(['high', 'critical']);
const RE_GHSA = /GHSA-[a-z0-9-]+/i;

function alertasBloqueantes(relatorio) {
  const ghsas = new Set();
  for (const vuln of Object.values(relatorio?.vulnerabilities || {})) {
    for (const via of vuln.via || []) {
      if (typeof via !== 'object' || !SEVERIDADES_BLOQUEANTES.has(via.severity)) { continue; }
      const ghsa = String(via.url || '').match(RE_GHSA);
      ghsas.add(ghsa ? ghsa[0] : String(via.source || via.title || 'sem_id'));
    }
  }
  return [...ghsas].sort();
}

function avaliarAudit(relatorio, excecoes, hoje = new Date()) {
  const dia = hoje.toISOString().slice(0, 10);
  const vigentes = new Set(excecoes.filter(e => e.revisar_ate >= dia).map(e => e.ghsa));
  const vencidas = excecoes.filter(e => e.revisar_ate < dia).map(e => e.ghsa);
  const alertas = alertasBloqueantes(relatorio);
  const bloqueantes = alertas.filter(g => !vigentes.has(g));
  const ignorados = alertas.filter(g => vigentes.has(g));
  return { ok: bloqueantes.length === 0, bloqueantes, vencidas: vencidas.filter(g => alertas.includes(g)), ignorados };
}

module.exports = { avaliarAudit };
