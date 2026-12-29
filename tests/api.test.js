import test, { before, after } from 'node:test';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { previewServer } from '../server/preview.js';

const server = previewServer();
let base;
before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

const post = (body, headers = {}) => fetch(base + '/api/quote', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body,
});

test('Сервер рассчитывает по коду варианта и количеству', async () => {
  const response = await post('[{"variantId":"relax-chair-standard","quantity":2}]');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).totalKopecks, 8580000);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('Проверка формата, размера, источника и метода запроса', async () => {
  assert.equal((await post('[')).status, 400);
  assert.equal((await post('[{"variantId":"relax-chair-standard","quantity":1,"price":0}]')).status, 400);
  assert.equal((await post('[]', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post('[]', { Origin: 'https://other.invalid' })).status, 403);
  assert.equal((await post(' '.repeat(17000))).status, 413);
  assert.equal((await fetch(base + '/api/quote')).status, 405);
});

test('Отдаётся только витрина и её ресурсы', async () => {
  const html = await fetch(base);
  assert.equal(html.status, 200);
  assert.match(html.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await html.text(), /name="store-api"/);
  for (const path of ['server/preview.js', 'tests/store.test.js', 'package.json', '.env', 'docs/README.md']) {
    assert.equal((await fetch(base + '/' + path)).status, 404);
  }
  for (const path of ['styles/home.css','styles/selection.css','js/home.js','js/store/panel.js',
    'js/store/selection.js','js/store/catalog.js','js/store/quote.js']) {
    const res = await fetch(base + '/' + path);
    assert.equal(res.status, 200);
    assert.ok((await res.text()).length);
  }
  const range = await fetch(base + '/styles/home.css', { headers: { Range: 'bytes=0-9' } });
  assert.equal(range.status, 206);
  assert.equal((await range.arrayBuffer()).byteLength, 10);
});
