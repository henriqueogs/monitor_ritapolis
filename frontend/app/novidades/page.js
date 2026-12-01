import DocumentosContent from '../documentos/DocumentosContent';

// Rota própria (e não /acervo?ordem=publicacao) para o menu destacar "Novidades"
// só aqui: o destaque compara pathname. Mesma listagem do acervo, por publicação (§11.2).
export const dynamic = 'force-dynamic';

export default async function NovidadesPage({ searchParams }) {
  const params = await searchParams;
  return <DocumentosContent searchParams={{ ...params, ordem: 'publicacao' }} basePath="/novidades" />;
}
