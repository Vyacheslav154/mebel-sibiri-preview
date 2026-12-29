import { readFile } from 'node:fs/promises';

const template = await readFile(new URL('../catalog.html', import.meta.url), 'utf8');

function escape(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

// Одна выборка опубликованных вариантов формирует и заголовок страницы, и данные для корзины.
export async function storefront(res, catalog, code) {
  const cards = await catalog.cards();
  const model = code && cards.find((row) => row.modelId === code);
  const title = code ? model?.title || 'Товар не найден' : 'Каталог мебели';
  const json = JSON.stringify(cards).replaceAll('<', '\\u003c');
  const html = template
    .replace('Каталог мебели ·', () => escape(title) + ' ·')
    .replace('application/json">[]', () => 'application/json">' + json);
  res.writeHead(code && !model ? 404 : 200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
}

export function linkHome(page) {
  const sections = {
    divany: ['Диваны'],
    krovati: ['Кровати'],
    'kresla-i-stulya': ['Кресла', 'Стулья', 'Кресла и стулья', 'Барные стулья'],
  };
  const links = {
    'divan-relaks': 'relax-sofa',
    'kreslo-relaks': 'relax-chair',
    'kreslo-boston-1': 'boston1',
    'kreslo-bono': 'bono',
    'kreslo-bono-3': 'bono3',
  };
  return page
    .replaceAll('href="#catalog"', 'href="/catalog"')
    .replace('action="https://mebelsibiri.com/magazin/search"', 'action="/catalog"')
    .replace('name="s[name]"', 'name="q"')
    .replace('<h2>Каталог</h2>', '<h2><a href="/catalog">Каталог</a></h2>')
    .replace(/href="https:\/\/mebelsibiri\.com\/folder\/([a-z-]+)"/g, (match, slug) => {
      if (!sections[slug]) return match;
      const params = new URLSearchParams();
      for (const value of sections[slug]) params.append('category', value);
      return 'href="/catalog?' + params.toString().replaceAll('&', '&amp;') + '"';
    })
    .replace(/href="https:\/\/mebelsibiri\.com\/(?:magazin\/)?product\/([a-z0-9-]+)"/g, (match, slug) =>
      links[slug] ? 'href="/product/' + links[slug] + '"' : match
    )
    .replace('class="hit-link" href="#boston7"', 'class="hit-link" href="/product/boston7"')
    .replace(
      '<a class="action" href="tel:+79831330002">Уточнить цену и наличие</a>',
      '<a class="action" href="/product/boston7">Выбрать исполнение</a>'
    );
}
