'use strict';

const fs = require('fs');
const path = require('path');

const ler = (rel) => fs.readFileSync(path.join(__dirname, '../frontend/app', rel), 'utf8');

// O destaque do menu compara só o pathname: "Novidades" precisa de rota própria,
// senão /acervo (sem ?ordem) acende o item "Novidades".
describe('rota /novidades', () => {
  it('menu aponta Novidades para /novidades, sem query string', () => {
    expect(ler('components/NavLinks.js')).toMatch(/href: '\/novidades', label: 'Novidades'/);
  });

  it('a página força ordem=publicacao e pagina dentro de /novidades', () => {
    const page = ler('novidades/page.js');
    expect(page).toMatch(/ordem: 'publicacao'/);
    expect(page).toMatch(/basePath="\/novidades"/);
    expect(page).toMatch(/dynamic = 'force-dynamic'/);
  });

  it('"Ver todas" da home leva para /novidades', () => {
    expect(ler('_home/components/UltimasPublicacoesData.js')).toMatch(/href="\/novidades"/);
  });

  it('hero da home tem botão "Últimas publicações" para /novidades', () => {
    expect(ler('_home/components/HomeHero.js')).toMatch(/href="\/novidades"[^>]*>\s*Últimas publicações/);
  });

  it('card de últimas publicações vem depois dos cards das áreas', () => {
    const home = ler('_home/index.js');
    expect(home.indexOf('<HomeHubsData />')).toBeGreaterThan(-1);
    expect(home.indexOf('<UltimasPublicacoesData />')).toBeGreaterThan(home.indexOf('<HomeHubsData />'));
  });
});
