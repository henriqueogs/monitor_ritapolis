import Link from 'next/link';
import { fetchPainelCidadao } from '../../lib/api';
import DocumentPreview from './DocumentPreview';

// Feed único "o que saiu de novo" (Prefeitura + Câmara, todos os tipos),
// ordenado por data de publicação no backend (listPublicacoesRecentes, §11.2).
// Mesmo fetch de LimitsAndSourcesData -- o cache do Next deduplica.
export default async function UltimasPublicacoesData() {
  const painel = await fetchPainelCidadao().catch(() => ({ publicacoes_recentes: [] }));
  const documentos = painel.publicacoes_recentes || [];
  if (!documentos.length) return null;

  return (
    <section className="section-block" id="ultimas">
      <div className="section-head">
        <div>
          <h2>Últimas publicações</h2>
          <p className="section-note">
            Tudo o que a Prefeitura e a Câmara publicaram por último, de todas as áreas, pela data de
            publicação.
          </p>
        </div>
        <div className="section-aside">
          <Link href="/acervo?ordem=publicacao" prefetch={false}>
            Ver todas →
          </Link>
        </div>
      </div>
      <div className="citizen-list">
        {documentos.map((documento) => (
          <DocumentPreview key={documento.id} documento={documento} />
        ))}
      </div>
    </section>
  );
}
