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
