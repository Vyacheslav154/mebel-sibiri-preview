import test, { before, after } from 'node:test';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import pg from 'pg';
import { TOTP } from 'otpauth';
import { adminServer } from './server.js';
import { provision } from './auth.js';
import { connectCatalog } from '../catalog-db.js';

const key = randomBytes(32);
const password = randomBytes(25).toString('hex');
const ownerUrl = process.env.TEST_DATABASE_URL;
const panelUrl = process.env.TEST_ADMIN_URL;
const readerUrl = process.env.TEST_READER_URL;
if (!ownerUrl || !panelUrl || !readerUrl) throw Error('Use dedicated test database URLs');
const owner = new pg.Client({ connectionString: ownerUrl });
const panel = new pg.Client({ connectionString: panelUrl });
let server, base, reader;
before(async () => {
  await owner.connect();
  await panel.connect();
  const db = async (client) => (await client.query('SELECT current_database() AS name')).rows[0].name;
  assert.match(await db(owner), /_test$/);
  assert.equal(await db(panel), await db(owner));
  reader = await connectCatalog(readerUrl);
  server = await adminServer(panelUrl, key);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
  server?.close();
  await Promise.all([owner.end(), panel.end(), reader?.close()]);
});
function request(path, cookie = '', data, origin = base) {
  return fetch(base + path, {
    method: data ? 'POST' : 'GET',
    headers: { cookie, origin },
    body: data ? new URLSearchParams(data) : undefined,
    redirect: 'manual',
  });
}
async function signIn(role) {
  const login = randomUUID();
  const secret = await provision(owner, key, login, password, role);
  const credentials = { login, password, otp: new TOTP({ secret }).generate() };
  const res = await request('/login', '', credentials);
  assert.equal(res.status, 303);
  const header = res.headers.get('set-cookie');
  assert.match(header, /HttpOnly; SameSite=Strict/);
  const cookie = header.split(';')[0];
  const home = await (await request('/', cookie)).text();
  const csrf = home.match(/name="csrf" value="([^"]+)"/)[1];
  return { login, cookie, csrf, credentials };
}
async function revision(path, user) {
  const html = await (await request(path, user.cookie)).text();
  return html.match(/name="revision" value="([^"]+)"/)[1];
}
test('Панель не открывается анонимно, роль БД не читает покупателей и заказы', async () => {
  for (const path of ['/', '/new', '/events', '/products/boston7', '/categories']) {
    assert.equal((await request(path)).headers.get('location'), '/login');
  }
  await assert.rejects(adminServer(ownerUrl, key), /restricted/);
  for (const table of ['vault.account', 'vault.contact', 'shop.orders', 'integration.inbox']) {
    await assert.rejects(panel.query('SELECT * FROM ' + table), { code: '42501' });
  }
});
test('Второй фактор, повтор кода, чужой источник, подмена формы, выход', async () => {
  const user = await signIn('director');
  assert.equal((await request('/login', '', user.credentials)).status, 401);
  assert.equal((await request('/login', '', { ...user.credentials, password: 'bad' })).status, 401);
  assert.equal((await request('/new', user.cookie, { csrf: 'bad' })).status, 403);
  assert.equal(
    (await request('/new', user.cookie, { csrf: user.csrf }, 'https://example.invalid')).status,
    403
  );
  assert.equal((await request('/logout', user.cookie, { csrf: user.csrf })).status, 303);
  assert.equal((await request('/', user.cookie)).headers.get('location'), '/login');
});
test('Черновик, разграничение цен, публикация, журнал, конфликт, отзыв доступа', async () => {
  const editor = await signIn('editor');
  const director = await signIn('director');
  const manager = await signIn('pricing');
  const code = randomUUID();
  const path = '/products/' + code;
  const title = '<b>Бостон</b>';
  const id = code + '-standard';
  assert.equal((await request('/events', editor.cookie)).status, 403);
  assert.equal((await request('/new', manager.cookie)).status, 403);
  assert.equal((await request('/new', editor.cookie, { csrf: editor.csrf, code, title })).status, 303);
  assert.deepEqual(await reader.offers([id]), []);
  const html = await (await request(path, editor.cookie)).text();
  assert.ok(html.includes('&lt;b&gt;Бостон&lt;/b&gt;'));
  const edit = {
    csrf: editor.csrf,
    revision: await revision(path, editor),
    title: 'Стул',
    description: 'Дерево',
    category: '',
    visibility: 'published',
    ['label_' + id]: 'Обычный',
    ['sku_' + id]: code,
  };
  assert.equal((await request(path, editor.cookie, { ...edit, ['price_' + id]: '1' })).status, 403);
  assert.deepEqual(await reader.offers([id]), []);
  assert.equal((await request(path, editor.cookie, edit)).status, 303);
  assert.equal((await request(path, editor.cookie, edit)).status, 409);
  const price = { csrf: manager.csrf, revision: await revision(path, manager), ['price_' + id]: '19000,51' };
  assert.equal((await request(path, manager.cookie, { ...price, title: 'Другое' })).status, 403);
  assert.equal((await request(path, manager.cookie, price)).status, 303);
  assert.equal((await reader.cards()).find((row) => row.variantId === id).title, 'Стул');
  assert.equal((await reader.estimate([{ variantId: id, quantity: 2 }])).totalKopecks, 3800102);
  assert.match(await (await request('/events', director.cookie)).text(), /Изменена цена/);
  await owner.query(
    'UPDATE shop.staff SET active=false WHERE id IN (SELECT id FROM backoffice.staff WHERE login_key=$1)',
    [editor.login]
  );
  assert.equal((await request('/', editor.cookie)).headers.get('location'), '/login');
});

test('Галерея, привязка к исполнению, изоляция черновика и откат ошибочного сохранения', async () => {
  const { readFile } = await import('node:fs/promises');
  const { previewServer } = await import('../preview.js');
  const live = previewServer(reader).listen(0, '127.0.0.1');
  await once(live, 'listening');
  try {
    const origin = 'http://127.0.0.1:' + live.address().port;
    const user = await signIn('editor');
    const code = randomUUID();
    const id = code + '-standard';
    const path = '/products/' + code;
    const picture = await readFile(new URL('../../db/examples/boston1-1.webp', import.meta.url));
    await request('/new', user.cookie, { csrf: user.csrf, code, title: 'Галерея' });
    let extra = {};
    async function submit(rows, visibility = 'draft', blob = picture) {
      const data = new FormData();
      const fields = {
        csrf: user.csrf,
        revision: await revision(path, user),
        title: 'Галерея',
        category: '',
        description: 'Описание',
        visibility,
        ['sku_' + id]: '',
        ['label_' + id]: 'Синий',
        ['colour_' + id]: 'Синий',
        ['upholstery_' + id]: 'Ткань',
        ['swatch_' + id]: '#204060',
        ['active_' + id]: 'yes',
        ...extra,
        specs: JSON.stringify([['Ширина', '510 мм']]),
        gallery: JSON.stringify(rows),
      };
      for (const [name, value] of Object.entries(fields)) data.append(name, value);
      rows.forEach((row, i) => {
        if (!row.id) data.append('image_' + i, new Blob([blob], { type: 'image/webp' }), 'photo.webp');
      });
      return fetch(base + path, {
        method: 'POST',
        body: data,
        headers: { cookie: user.cookie, origin: base, 'X-CSRF-Token': user.csrf },
      });
    }
    const row = { id: '', variant: id, alt: 'Первый' };
    assert.equal((await submit([row], 'draft', Buffer.from('bad file'))).status, 400);
    assert.equal((await submit([row, { ...row, alt: 'Второй' }])).status, 200);
    const photos = async () =>
      (
        await owner.query(
          `SELECT m.id FROM shop.media m JOIN shop.product p ON p.id=m.product_id
      WHERE p.code=$1 ORDER BY m.position`,
          [code]
        )
      ).rows.map((p) => p.id);
    const [a, b] = await photos();
    const image = '/photos/' + b + '.webp';
    assert.equal((await request(image)).status, 303);
    assert.equal((await request(image, user.cookie)).headers.get('content-type'), 'image/webp');
    assert.equal((await fetch(origin + image)).status, 404);
    assert.equal(
      (
        await submit([
          { ...row, id: b },
          { ...row, id: b },
        ])
      ).status,
      400
    );
    assert.deepEqual(await photos(), [a, b]);
    assert.equal((await submit([{ ...row, id: b, variant: 'another-model' }])).status, 400);
    assert.equal((await submit([{ ...row, id: b }], 'published')).status, 200);
    assert.deepEqual(await photos(), [b]);
    assert.equal((await request('/photos/' + a + '.webp', user.cookie)).status, 404);
    const card = (await reader.cards()).find((c) => c.modelId === code);
    assert.equal(card.photos[0].variant, id);
    assert.equal(card.swatch, '#204060');
    const page = origin + '/product/' + code;
    const visible = async (url) => {
      const response = await fetch(url);
      assert.equal(response.status, 200);
      const html = await response.text();
      const json = html.match(/id="catalog-data" type="application\/json">([^<]+)</)[1];
      return JSON.parse(json).filter((c) => c.modelId === code);
    };
    assert.deepEqual(await visible(origin + '/catalog'), [card]);
    assert.deepEqual(await visible(page), [card]);
    assert.deepEqual(card.specs, [['Ширина', '510 мм']]);
    assert.equal((await fetch(origin + image)).headers.get('content-type'), 'image/webp');
    assert.equal((await fetch(origin + '/photos/' + b + '-small.webp')).status, 200);
    const second = code + '-green';
    assert.equal(
      (
        await request(path + '/variant', user.cookie, {
          csrf: user.csrf,
          revision: await revision(path, user),
          code: second,
          label: 'Второй',
        })
      ).status,
      303
    );
    assert.deepEqual(await visible(page), [card]);
    extra = {
      ['sku_' + second]: '',
      ['label_' + second]: 'Второй',
      ['colour_' + second]: 'Зелёный',
      ['upholstery_' + second]: 'Велюр',
      ['swatch_' + second]: 'invalid',
      ['active_' + second]: 'yes',
    };
    const publish = () => submit([{ ...row, id: b }], 'published');
    assert.equal((await publish()).status, 400);
    assert.deepEqual(await visible(page), [card]);
    extra['swatch_' + second] = '#118844';
    assert.equal((await publish()).status, 200);
    assert.equal((await visible(page)).length, 2);
    extra['active_' + id] = 'no';
    assert.equal((await publish()).status, 200);
    const remaining = await visible(page);
    assert.deepEqual(
      remaining.map((c) => [c.variantId, c.swatch, c.photos]),
      [[second, '#118844', []]]
    );
    assert.equal((await fetch(origin + image)).status, 404);
    await assert.rejects(reader.estimate([{ variantId: id, quantity: 1 }]));
    assert.equal((await submit([{ ...row, id: b }], 'hidden')).status, 200);
    assert.equal((await fetch(page)).status, 404);
    assert.deepEqual(await visible(origin + '/catalog'), []);
    assert.equal((await fetch(origin + image)).status, 404);
  } finally {
    live.close();
  }
});
