import test from 'node:test';
import assert from 'node:assert/strict';
import { checkFilters, filterCatalog, photosFor } from '../js/store/filter.js';
import { applyCards, getVariant, publishedProducts } from '../js/store/catalog.js';
import { linkHome, storefront } from '../server/storefront.js';
import { readFile } from 'node:fs/promises';

const blue = { id: 'blue', sku: 'A-007', colour: 'Синий', upholstery: 'Велюр', previewKopecks: 2290050 };
const beige = { id: 'beige', colour: 'Бежевый', upholstery: 'Лён', previewKopecks: 1500000 };
const items = [
  {
    id: 'chair',
    title: 'Кресло «Бостон 7»',
    category: 'Кресла',
    variants: [blue, beige],
    specs: [
      ['Ширина', '56,5 см'],
      ['Высота', '1 м'],
    ],
  },
  { id: 'sofa', title: 'Диван', category: 'Диваны', variants: [{ id: 'one', previewKopecks: null }] },
  { id: 'stool', title: 'Стул', category: 'Стулья', variants: [{ id: 'two', previewKopecks: 890000 }] },
];
const search = (query) => filterCatalog(items, new URLSearchParams(query));
const ids = (query) => search(query).map((x) => x.model.id);

test('Поиск и фильтры применяются к одному исполнению', () => {
  assert.deepEqual(ids('colour=синий&max=16000'), []);
  assert.deepEqual(ids('colour=Синий&fabric=лен'), []);
  assert.deepEqual(ids('colour=Синий&max=22900,49'), []);
  assert.equal(search('colour=Синий&min=22900.50&max=22900.50')[0].selected, blue);
  assert.equal(search('q=БОСТОН+7+a007')[0].selected, blue);
  assert.equal(search('fabric=лен')[0].selected, beige);
  assert.deepEqual(ids('category=Диваны&category=Стулья'), ['sofa', 'stool']);
});
test('Размеры с единицами, пропущенные значения и некорректный диапазон', () => {
  assert.deepEqual(ids('width=565&height=1000'), ['chair']);
  assert.deepEqual(ids('width=564'), []);
  assert.deepEqual(ids('min=5&max=4'), []);
  assert.ok(checkFilters(new URLSearchParams('min=abc')));
  assert.ok(checkFilters(new URLSearchParams('height=-1')));
});
test('Сортировка по наименьшей подходящей цене, без цены всегда в конце', () => {
  assert.deepEqual(ids('sort=asc'), ['stool', 'chair', 'sofa']);
  assert.deepEqual(ids('sort=desc'), ['chair', 'stool', 'sofa']);
  assert.deepEqual(ids('sort=name'), ['sofa', 'chair', 'stool']);
  assert.deepEqual(ids('priced=1'), ['chair', 'stool']);
  assert.equal(search('category=Кресла')[0].price, 1500000);
});
test('В галерее сначала выбранная обивка, затем общие фотографии', () => {
  const photos = [{ id: 1 }, { id: 2, variant: 'blue' }, { id: 3, variant: 'beige' }];
  assert.deepEqual(
    photosFor({ photos }, blue).map((p) => p.id),
    [2, 1]
  );
});
test('Повторная загрузка убирает снятые с публикации исполнения', () => {
  const rows = [blue, beige].map((v) => ({
    modelId: 'custom',
    variantId: v.id,
    title: 'Тест',
    unitKopecks: v.previewKopecks,
  }));
  applyCards(rows);
  assert.equal(publishedProducts()[0].variants.length, 2);
  applyCards(rows.slice(1));
  assert.equal(getVariant('blue'), undefined);
  applyCards([]);
  assert.deepEqual(publishedProducts(), []);
});
test('Ссылки с главной и безопасная вставка текста карточки', async () => {
  const home = linkHome(await readFile(new URL('../index.html', import.meta.url), 'utf8'));
  assert.match(home, /href="\/catalog"/);
  assert.match(home, /action="\/catalog"/);
  assert.match(home, /href="\/product\/boston7"/);
  const data = [
    { modelId: 'new', title: '</title><script>alert(1)</script>', description: '</script><img src=x> $&' },
  ];
  let html;
  const res = {
    writeHead() {
      return this;
    },
    end(body) {
      html = body;
    },
  };
  await storefront(res, { cards: async () => data }, 'new');
  assert.ok(!html.includes(data[0].title) && !html.includes('</script><img'));
  assert.deepEqual(JSON.parse(html.match(/id="catalog-data" type="application\/json">([^<]+)</)[1]), data);
});
