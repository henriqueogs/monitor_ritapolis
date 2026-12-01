import Link from 'next/link';
import DocumentList from '../components/DocumentList';
import Pagination from '../components/Pagination';
import SectionBlock from '../components/SectionBlock';
import { fetchBusca, fetchDocumentos, fetchEstatisticas } from '../lib/api';
import DocumentFilters from './components/DocumentFilters';
import YearFilter from './components/YearFilter';

function currentValue(searchParams, key) {
  return typeof searchParams?.[key] === 'string' ? searchParams[key] : '';
}

function buildFilters(searchParams) {
  return {
    q: currentValue(searchParams, 'q'),
    fonte: currentValue(searchParams, 'fonte'),
    tipo: currentValue(searchParams, 'tipo'),
    ano: currentValue(searchParams, 'ano'),
    status: currentValue(searchParams, 'status'),
    qualidade: currentValue(searchParams, 'qualidade'),
    ordem: currentValue(searchParams, 'ordem'),
    pagina: currentValue(searchParams, 'pagina') || '1',
    limite: '20'
  };
}

function preservedFilters(filters) {
  return {
    q: filters.q,
    fonte: filters.fonte,
    tipo: filters.tipo,
    ano: filters.ano,
    status: filters.status,
    qualidade: filters.qualidade,
    ordem: filters.ordem
  };
}

export default async function DocumentosContent({ searchParams: searchParamsPromise, basePath = '/acervo' }) {
  // Next 16: searchParams é Promise (await também aceita objeto já resolvido).
  const searchParams = await searchParamsPromise;
  const filters = buildFilters(searchParams);
  // Usar FTS5 quando há termo de busca — resultados ordenados por relevância com snippets
  const fetchFn = filters.q && filters.q.length >= 2 ? fetchBusca : fetchDocumentos;
  const [data, estatisticas] = await Promise.all([fetchFn(filters), fetchEstatisticas()]);
  const isNovidades = filters.ordem === 'publicacao';

  return (
    <main className="page-container">
      <div className="page-title">
        <h1>{isNovidades ? 'Novidades' : 'Acervo de documentos'}</h1>
        <p>
          {isNovidades
            ? 'Tudo o que a Prefeitura e a Câmara publicaram, pela data de publicação, do mais recente ao mais antigo.'
            : 'Use filtros simples para encontrar publicacoes por assunto, fonte, tipo ou ano.'}
        </p>
      </div>

      <DocumentFilters filters={filters} action={basePath} />
      <YearFilter anos={estatisticas.por_ano || []} filters={filters} basePath={basePath} />

      {filters.q && filters.q.length >= 2 && (
        <p style={{ margin: '0 0 16px', fontSize: 13 }}>
          <Link href={`/transparencia/empenhos?q=${encodeURIComponent(filters.q)}`}>
            Buscar “{filters.q}” também nos empenhos do Dinheiro público →
          </Link>
        </p>
      )}

      <SectionBlock
        title={`${data.total} documentos encontrados`}
        description={
          isNovidades
            ? 'Sem data de publicação vão ao fim. Fonte oficial sempre disponivel no detalhe.'
            : 'Resultados separados por ano, com fonte oficial sempre disponivel no detalhe.'
        }
      >
        <DocumentList
          documentos={data.dados}
          groupedByYear={!isNovidades}
          emptyMessage="Nenhum documento encontrado com esses filtros. Tente buscar por uma palavra mais geral ou remover algum filtro."
        />
        <Pagination
          basePath={basePath}
          filters={preservedFilters(filters)}
          total={data.total}
          pagina={data.pagina}
          limite={data.limite}
        />
      </SectionBlock>
    </main>
  );
}
