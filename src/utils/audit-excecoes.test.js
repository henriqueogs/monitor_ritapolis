'use strict';
const { avaliarAudit } = require('./audit-excecoes');

function relatorio(vias) {
  return { vulnerabilities: { domutils: { severity: 'high', via: vias }, cheerio: { severity: 'high', via: ['domutils'] } } };
}
const alto = (ghsa) => ({ url: `https://github.com/advisories/${ghsa}`, severity: 'high', title: 't' });
const moderado = (ghsa) => ({ url: `https://github.com/advisories/${ghsa}`, severity: 'moderate', title: 't' });
const HOJE = new Date('2026-12-31T12:00:00Z');

describe('audit-excecoes', () => {
  describe('avaliarAudit', () => {
    it('aprova quando todo alerta alto está numa exceção vigente', () => {
      const excecoes = [{ ghsa: 'GHSA-aaaa', revisar_ate: '2027-01-31', motivo: 'sem correção compatível' }];

      const r = avaliarAudit(relatorio([alto('GHSA-aaaa'), moderado('GHSA-bbbb')]), excecoes, HOJE);

      expect(r).toEqual({ ok: true, bloqueantes: [], vencidas: [], ignorados: ['GHSA-aaaa'] });
    });

    it('reprova alerta alto fora da lista de exceções', () => {
      const r = avaliarAudit(relatorio([alto('GHSA-aaaa'), alto('GHSA-cccc')]),
        [{ ghsa: 'GHSA-aaaa', revisar_ate: '2027-01-31', motivo: 'x' }], HOJE);

      expect(r.ok).toBe(false);
      expect(r.bloqueantes).toEqual(['GHSA-cccc']);
    });

    it('reprova exceção vencida, mesmo que o alerta continue igual', () => {
      const r = avaliarAudit(relatorio([alto('GHSA-aaaa')]),
        [{ ghsa: 'GHSA-aaaa', revisar_ate: '2026-12-30', motivo: 'x' }], HOJE);

      expect(r).toMatchObject({ ok: false, bloqueantes: ['GHSA-aaaa'], vencidas: ['GHSA-aaaa'] });
    });

    it('trata critical como bloqueante e ignora alertas moderados', () => {
      const critico = { url: 'https://github.com/advisories/GHSA-dddd', severity: 'critical' };

      const r = avaliarAudit(relatorio([critico, moderado('GHSA-bbbb')]), [], HOJE);

      expect(r.bloqueantes).toEqual(['GHSA-dddd']);
    });

    it('aprova relatório sem vulnerabilidades', () => {
      expect(avaliarAudit({ vulnerabilities: {} }, [], HOJE).ok).toBe(true);
    });
  });
});
