import { formatDate, formatMoney, formatTimestampUtc } from '../../../lib/format';

// Códigos da tabela SUBEMPENHOS do Portal. Código sem rótulo conhecido aparece como está.
const TIPO_MOVIMENTO = {
  EO: 'Empenho ordinário',
  EE: 'Empenho estimativo',
  EG: 'Empenho global',
  SE: 'Liquidação e pagamento (subempenho)',
  AN: 'Anulação',
};

const th = { padding: '8px', textAlign: 'left', fontWeight: 600 };
const thNum = { ...th, textAlign: 'right' };
const td = { padding: '8px', borderBottom: '1px solid var(--border)', verticalAlign: 'top' };
const tdNum = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' };

const rotuloTipo = (tipo) => TIPO_MOVIMENTO[tipo] || `Lançamento ${tipo || '?'} (código do Portal)`;

function Total({ rotulo, valor, destaque }) {
  return (
    <div className="document-row-field">
      <span>{rotulo}</span>
      <strong style={destaque ? { color: 'var(--success)' } : undefined}>{formatMoney(valor, '—')}</strong>
    </div>
  );
}

function celula(data, valor) {
  if (valor == null && !data) return '—';
  return (
    <>
      {formatMoney(valor, '—')}
      {data ? <span style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)' }}>{formatDate(data)}</span> : null}
    </>
  );
}

/**
 * Totais oficiais ("Total Orçamentária") e cada lançamento do empenho no Portal: anulações,
 * liquidações e pagamentos — inclusive de empenhos estimativos/globais, que o CSV não traz.
 */
export default function ExecucaoEmpenho({ execucao, portal }) {
  // Sem a linha oficial de totais, só os lançamentos são exibidos — nada de total inferido.
  const temTotais = execucao.empenhado != null && execucao.pago != null;
  const saldo = temTotais ? execucao.empenhado - execucao.pago : null;
  // Pago acima do empenhado não é escondido: aparece como divergência a conferir na fonte.
  const pagoAcima = saldo != null && saldo < 0;
  return (
    <>
      {temTotais ? (
        <div className="document-row-meta" style={{ gap: 28, flexWrap: 'wrap', marginBottom: 14 }}>
          <Total rotulo="Empenhado" valor={execucao.empenhado} />
          <Total rotulo="Liquidado" valor={execucao.liquidado} />
          <Total rotulo="Pago" valor={execucao.pago} destaque />
          {pagoAcima ? (
            <Total rotulo="Pago acima do empenhado (calculado — conferir no Portal)" valor={-saldo} />
          ) : (
            <Total rotulo="Saldo do empenho sem pagamento (calculado)" valor={saldo} />
          )}
        </div>
      ) : null}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ borderBottom: '2px solid var(--border)' }}>
              <th scope="col" style={th}>Lançamento</th>
              <th scope="col" style={th}>Data</th>
              <th scope="col" style={thNum}>Empenhado</th>
              <th scope="col" style={thNum}>Liquidado</th>
              <th scope="col" style={thNum}>Pago</th>
            </tr>
          </thead>
          <tbody>
            {execucao.movimentos.map((m) => (
              <tr key={m.ordem}>
                <td style={td}>
                  {rotuloTipo(m.tipo)}
                  {m.subempenho ? (
                    <span style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)' }}>nº {m.subempenho}</span>
                  ) : null}
                </td>
                <td style={td}>{m.data_empenho ? formatDate(m.data_empenho) : '—'}</td>
                <td style={tdNum}>{formatMoney(m.valor_empenhado, '—')}</td>
                <td style={tdNum}>{celula(m.data_liquidacao, m.valor_liquidado)}</td>
                <td style={tdNum}>{celula(m.data_pagamento, m.valor_pago)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '10px 0 0' }}>
        {temTotais
          ? 'Empenhado, liquidado e pago conforme a linha “Total Orçamentária”; o saldo sem pagamento é empenhado menos pago (em empenho estimativo ou global, saldo não é dívida). Fonte: '
          : 'Lançamentos conforme '}
        <a href={portal?.url} target="_blank" rel="noopener noreferrer">
          {portal?.especifico ? 'detalhamento oficial do empenho no Portal da Transparência ↗' : 'Portal da Transparência (busca manual) ↗'}
        </a>
        {execucao.atualizado_em ? `, conferido em ${formatTimestampUtc(execucao.atualizado_em)}` : ''}.
      </p>
    </>
  );
}
