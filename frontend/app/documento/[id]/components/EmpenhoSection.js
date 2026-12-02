import Link from 'next/link';
import SectionBlock from '../../../components/SectionBlock';
import { formatDate, formatMoney, formatTimestampUtc } from '../../../lib/format';
import { HOST_PORTAL_TRANSPARENCIA, PORTAL_TRANSPARENCIA_DESPESAS } from '../../../../lib/ente';

// Listagem genérica do Portal — usada só como aside da seção; cada empenho tem
// deep-link próprio (`emp.portal.url`), montado pela API.
const PORTAL_BASE = PORTAL_TRANSPARENCIA_DESPESAS;

function PortalLink({ label = 'Ver no Portal ↗' }) {
  return (
    <a
      href={PORTAL_BASE}
      target="_blank"
      rel="noopener noreferrer"
      className="availability-badge is-gov origin-badge"
    >
      {label}
    </a>
  );
}

function tipoLabel(tipo) {
  if (!tipo) return 'Empenho';
  const t = String(tipo).toLowerCase();
  if (t.includes('ordinário') || t.includes('ordinario')) return 'Ord.';
  if (t.includes('estimativo')) return 'Est.';
  if (t.includes('global')) return 'Global';
  return tipo;
}

function ResumoEmpenhos({ resumo }) {
  if (!resumo || !resumo.n_empenhos) return null;
  return (
    <div className="document-row-meta" style={{ marginBottom: '16px', gap: '24px' }}>
      <span>
        <strong>{resumo.n_empenhos}</strong> empenho{resumo.n_empenhos !== 1 ? 's' : ''}
      </span>
      {resumo.valor_empenhado != null ? (
        <span>
          Empenhado (ordinário): <strong>{formatMoney(resumo.valor_empenhado)}</strong>
        </span>
      ) : null}
      {resumo.valor_estimado_global > 0 ? (
        <span style={{ color: 'var(--text-muted)' }}>
          + {formatMoney(resumo.valor_estimado_global)} em empenhos estimativos/globais (previsão, fora do total)
        </span>
      ) : null}
      {resumo.primeiro_empenho ? (
        <span>
          Período: {formatDate(resumo.primeiro_empenho)}
          {resumo.ultimo_pagamento ? ` → ${formatDate(resumo.ultimo_pagamento)}` : ''}
        </span>
      ) : null}
    </div>
  );
}

// Quanto foi pago de fato, pelos totais oficiais do detalhe de cada empenho no Portal. Um
// valor por mandato (exercício do empenho): o mandato mais recente em destaque, os anteriores
// como secundários — nunca somados entre si.
const intervalo = (anos) => (anos.length > 1 ? `${anos[0]}–${anos[anos.length - 1]}` : `${anos[0]}`);

function ResumoExecucao({ execucao }) {
  if (!execucao?.por_mandato?.length) return null;
  const [atual, ...anteriores] = execucao.por_mandato;
  const rotuloMandato = (m) => `mandato ${m.inicio}–${m.fim}`;
  return (
    <div style={{ marginBottom: '16px' }}>
      <div className="document-row-meta" style={{ gap: '24px' }}>
        <span>
          Pago nos empenhos (ordinários, estimativos e globais) de {intervalo(atual.anos)} ({rotuloMandato(atual)}):{' '}
          <strong style={{ color: 'var(--success)' }}>{formatMoney(atual.valor_pago)}</strong>
        </span>
        <span>
          Liquidado: <strong>{formatMoney(atual.valor_liquidado)}</strong>
        </span>
      </div>
      {anteriores.map((m) => (
        <div key={m.mandato} className="document-row-meta" style={{ gap: '24px', color: 'var(--text-muted)' }}>
          <span>
            Pago nos empenhos de {intervalo(m.anos)} ({rotuloMandato(m)}): {formatMoney(m.valor_pago)}
          </span>
        </div>
      ))}
      <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '6px 0 0' }}>
        Totais oficiais conferidos no Portal em {execucao.n_com_execucao} de {execucao.n_empenhos} empenho
        {execucao.n_empenhos !== 1 ? 's' : ''} (ordinários, estimativos e globais)
        {execucao.conferido_em ? ` (dado mais antigo conferido em ${formatTimestampUtc(execucao.conferido_em)})` : ''}.
        Pagamentos de anos seguintes (restos a pagar) entram no ano do empenho.
      </p>
    </div>
  );
}

export default function EmpenhoSection({ empenhos: data }) {
  const resumo = data?.resumo || null;
  const execucao = data?.execucao || null;
  const empenhos = data?.empenhos || [];

  const portalAside = <PortalLink label="Ver no Portal ↗" />;

  if (!empenhos.length) {
    return (
      <SectionBlock
        title="Empenhos e pagamentos"
        description="Dados do Portal da Transparência — empenhos, liquidações e pagamentos vinculados a este processo."
        aside={<PortalLink label="Abrir Portal ↗" />}
      >
        <p className="empty-state">
          Nenhum empenho vinculado a este processo no Portal da Transparência.
        </p>
      </SectionBlock>
    );
  }

  return (
    <SectionBlock
      title="Empenhos e pagamentos"
      description={`Fonte: Portal da Transparência (${HOST_PORTAL_TRANSPARENCIA}). Vinculados pelo número do processo informado no Portal (na falta dele, pela modalidade).`}
      aside={portalAside}
    >
      <ResumoEmpenhos resumo={resumo} />
      <ResumoExecucao execucao={execucao} />
      <div className="products-table">
        {empenhos.map((emp) => (
          <article key={emp.id} className="product-row">
            <div className="product-row-main">
              <div className="document-row-meta">
                <span>{emp.exercicio_orcamento}</span>
                <Link href={`/empenho/${emp.id}`} style={{ fontWeight: 600 }}>
                  Empenho {emp.empenho}
                </Link>
                {emp.tipo ? <span>{tipoLabel(emp.tipo)}</span> : null}
                <a
                  href={emp.portal?.url || PORTAL_BASE}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="availability-badge is-gov"
                  title={
                    emp.portal?.especifico
                      ? `Detalhamento oficial do empenho ${emp.empenho} no Portal da Transparência`
                      : 'Portal da Transparência (busca manual)'
                  }
                >
                  {emp.portal?.especifico ? '↗ Ver no Portal' : '↗ Portal (busca manual)'}
                </a>
              </div>
              <h3>{emp.credor_nome || 'Credor não identificado'}</h3>
              {emp.historico ? <p>{emp.historico}</p> : null}
              {emp.credor_cnpj ? (
                <span className="product-source-line">CNPJ: {emp.credor_cnpj}</span>
              ) : null}
            </div>
            <div className="product-row-side">
              <div className="document-row-field">
                <span>Valor</span>
                <strong>{formatMoney(emp.valor)}</strong>
              </div>
              <div className="document-row-field">
                <span>Empenho</span>
                <strong>{formatDate(emp.data_empenho) || '—'}</strong>
              </div>
              {emp.execucao ? (
                <div className="document-row-field">
                  <span>Pago</span>
                  <strong style={{ color: 'var(--success)' }}>{formatMoney(emp.execucao.pago)}</strong>
                </div>
              ) : null}
              {emp.data_liquidacao ? (
                <div className="document-row-field">
                  <span>Liquidação</span>
                  <strong>{formatDate(emp.data_liquidacao)}</strong>
                </div>
              ) : null}
              {emp.data_pagamento ? (
                <div className="document-row-field">
                  <span>Pagamento</span>
                  <strong>{formatDate(emp.data_pagamento)}</strong>
                </div>
              ) : null}
            </div>
          </article>
        ))}
      </div>
    </SectionBlock>
  );
}
