import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getProduct, getVariant, models } from '../js/store/catalog.js';
import { MAX_LINES, MAX_QUANTITY, quote, InvalidCart } from '../js/store/quote.js';
import { emptySelection, readSelection, setQuantity, STORAGE_KEY, LEGACY_KEY } from '../js/store/selection.js';

const item = (variantId, quantity = 1) => ({ variantId, quantity });
const read = (data, key = STORAGE_KEY) =>
  readSelection({ getItem: k => k === key ? JSON.stringify(data) : null });

test('Все карточки, ссылки и избранное на главной соответствуют каталогу', async () => {
  const page = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /<style>|<script>|mebelsibiri\.com\/magazin\/cart/);
  const hits = [...page.matchAll(/<article class="hit-card" data-item="([^"]+)">([\s\S]*?)<\/article>/g)];
  assert.equal(hits.length, 4);
  for (const [, id, body] of hits) {
    const model = getProduct(id);
    assert.ok(body.includes('<h3>' + model.title + '</h3>'));
    assert.ok(body.includes('href="' + model.url + '"'));
    assert.ok(body.includes('data-add="' + id + '"'));
    assert.ok(body.includes('data-price'));
  }
  for (const [, id] of page.matchAll(/data-wish="([^"]+)"/g)) assert.ok(getProduct(id));
  for (const model of models) {
    assert.match(model.url, /^(#\w+|https:\/\/mebelsibiri\.com\/[a-z0-9/-]+)$/);
    for (const variant of model.variants) assert.equal(getVariant(variant.id).model, model);
  }
});

test('Выбор оснований и количество независимы, удаление одной позиции не трогает другую', () => {
  const first = setQuantity(emptySelection(), 'boston7-fixed', 2);
  const both = setQuantity(first, 'boston7-swivel', 3);
  assert.deepEqual(both.cart, [item('boston7-fixed', 2), item('boston7-swivel', 3)]);
  assert.deepEqual(setQuantity(both, 'boston7-swivel', 0), first);
  assert.equal(setQuantity(both, 'boston7-fixed', 5).cart[0].quantity, 5);
  assert.equal(setQuantity(both, 'boston7-fixed', -1), both);
  assert.equal(setQuantity(both, 'unknown', 1), both);
  assert.deepEqual(read(both), both);
});

test('Восстановление старого выбора не назначает основание за пользователя', () => {
  const migrated = read({ cart: ['relax-sofa', 'boston7', 'bad', 'boston7'], wish: ['bono3'] }, LEGACY_KEY);
  assert.deepEqual(migrated, { cart: [item('relax-sofa-standard')], wish: ['bono3'], undecided: ['boston7'] });
  assert.deepEqual(read(migrated), migrated);
  assert.deepEqual(setQuantity(migrated, 'boston7-fixed', 1).undecided, []);
});

test('Повреждённые или недоступные данные браузера не ломают корзину', () => {
  for (const getItem of [() => '{', () => { throw Error(); }, () => 'null']) {
    assert.deepEqual(readSelection({ getItem }), emptySelection());
  }
  const bad = { wish: ['bad', 'bono', 'bono'], cart: [false, null, {}, item('x'),
    item('boston7-fixed', 0), item('boston7-fixed', 3), item('boston7-fixed', 2),
    { ...item('relax-chair-standard'), price: 1 }] };
  assert.deepEqual(read(bad), { wish: ['bono'], cart: [item('boston7-fixed', 3), item('relax-chair-standard')], undecided: [] });
});

test('Предварительная сумма в копейках, внешний ориентир Ozon никогда не входит в итог', () => {
  const items = [item('relax-sofa-standard'), item('boston1-standard', 2)];
  assert.equal(quote(items).totalKopecks, 7672600);
  assert.equal(quote([]).totalKopecks, 0);
  const incomplete = quote([...items, item('boston7-fixed'), item('boston7-swivel')]);
  assert.equal(incomplete.subtotalKopecks, 7672600);
  assert.equal(incomplete.totalKopecks, null);
  assert.equal(incomplete.lines[2].amountKopecks, null);
});

test('Недопустимые коды, цены, повторы и количества отклоняются', () => {
  const valid = item('relax-chair-standard');
  for (const input of [{}, null, [null], [item('constructor')], [item('boston7')], [valid, valid],
    [ { ...valid, unitKopecks: 1 } ], Array(MAX_LINES + 1).fill(valid),
    ...[0, -1, 0.3, MAX_QUANTITY + 1, '1', true, null, NaN].map(q => [item(valid.variantId, q)])]) {
    assert.throws(() => quote(input), InvalidCart);
  }
});

test('Данные публикации меняют название, варианты и видимость в витрине', async () => {
  const live = await import('../js/store/catalog.js?preview');
  live.applyCards([{ modelId:'boston7',title:'Бостон',variantId:'boston7-blue',label:'Синий',unitKopecks:250050 }]);
  assert.equal(live.getProduct('boston7').title,'Бостон');
  assert.equal(live.getVariant('boston7-blue').variant.previewKopecks,250050);
  assert.equal(live.getProduct('relax-chair').variants.length,0);
  assert.equal(live.getVariant('boston7-fixed'),undefined);
});
