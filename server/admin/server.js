import { uploadForm, prepareGallery } from './gallery.js';
import { photoRoute, sendPhoto } from '../photos.js';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { audit, authenticate, encryptionKey, randomToken } from './auth.js';
import { catalog, categories, product, Problem, requireRight, save } from './catalog.js';
import * as view from './views.js';

const css = await readFile(new URL('./admin.css', import.meta.url));
const idle = 30 * 60 * 1000;
const lifetime = 8 * 60 * 60 * 1000;
const cookie = 'ms_staff';
const asset =
  /^\/assets\/(?:factory-logo\.png|(?:beige|boston-one|relax-sofa|relax-chair|bono-interior)\.webp)$/;

function redirect(res, path) {
  res.writeHead(303, { Location: path }).end();
}
function html(res, body, status = 200) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }).end(body);
}
async function parse(req, origin) {
  if (req.headers.origin !== origin) throw new Problem(403, 'Недопустимый источник запроса.');
  if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    throw new Problem(415, 'Неверный формат формы.');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > 65536) throw new Problem(413, 'Слишком большой запрос.');
    chunks.push(chunk);
  }
  const fields = Object.create(null);
  for (const [k, v] of new URLSearchParams(Buffer.concat(chunks).toString())) {
    if (Object.hasOwn(fields, k) || v.includes('\0')) throw new Problem(400, 'Некорректная форма.');
    fields[k] = v;
  }
  return fields;
}
export async function adminServer(connectionString, key) {
  if (!connectionString || key?.length !== 32) throw Error('Missing admin configuration');
  const pool = new pg.Pool({
    connectionString,
    max: 5,
    statement_timeout: 5000,
    connectionTimeoutMillis: 3000,
  });
  pool.on('error', () => console.error('Admin connection lost'));
  try {
    const {
      rows: [check],
    } = await pool.query(`SELECT has_schema_privilege('vault','USAGE') OR
      has_schema_privilege('integration','USAGE') OR has_table_privilege('shop.orders','SELECT') AS privileged`);
    if (check.privileged) throw Error();
    await pool.query('SELECT id FROM backoffice.staff LIMIT 0');
  } catch {
    await pool.end();
    throw Error('Check ADMIN_DATABASE_URL and restricted database grants');
  }

  // Один локальный процесс. После остановки сеансы недействительны.
  const sessions = new Map();
  let uploading = 0;
  let attempts = [],
    checking = 0;
  async function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'self'; img-src 'self' blob:; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    );
    const host = '127.0.0.1:' + req.socket.localPort;
    if (req.headers.host !== host || !req.url.startsWith('/') || req.url.startsWith('//'))
      return res.writeHead(403).end();
    const origin = 'http://' + host;
    const url = new URL(req.url, origin);
    const path = url.pathname;
    if (!['GET', 'POST'].includes(req.method)) return res.writeHead(405).end();
    const post = req.method === 'POST';
    if (!post && ['/editor.js', '/js/store/details.js', '/styles/details.css'].includes(path)) {
      const file = await readFile(
        new URL(path === '/editor.js' ? './editor.js' : '../..' + path, import.meta.url)
      );
      return res
        .writeHead(200, { 'Content-Type': path.endsWith('.css') ? 'text/css' : 'text/javascript' })
        .end(file);
    }
    if (!post && path === '/admin.css') return res.writeHead(200, { 'Content-Type': 'text/css' }).end(css);
    if (!post && asset.test(path)) {
      const file = await readFile(new URL('../..' + path, import.meta.url));
      return res
        .writeHead(200, { 'Content-Type': path.endsWith('.png') ? 'image/png' : 'image/webp' })
        .end(file);
    }
    const upload = post && req.headers['content-type']?.startsWith('multipart/form-data;');
    const form = post && !upload ? await parse(req, origin) : null;
    const token = req.headers.cookie
      ?.split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith(cookie + '='))
      ?.slice(cookie.length + 1);
    const now = Date.now();
    for (const [id, s] of sessions)
      if (s.last + idle <= now || s.start + lifetime <= now) sessions.delete(id);
    const session = sessions.get(token);
    const setCookie = (value) =>
      res.setHeader(
        'Set-Cookie',
        cookie + '=' + value + '; Path=/; HttpOnly; SameSite=Strict' + (value ? '' : '; Max-Age=0')
      );
    if (path === '/login') {
      if (!post) return html(res, view.login());
      if (upload) return res.writeHead(415).end();
      attempts = attempts.filter((t) => t > now - 60000);
      if (attempts.length >= 8 || checking >= 2) {
        res.setHeader('Retry-After', '60');
        return html(res, view.login('Слишком много попыток. Повторите через минуту.'), 429);
      }
      attempts.push(now);
      checking++;
      let client;
      try {
        client = await pool.connect();
        const id = await authenticate(client, key, form);
        if (!id) return html(res, view.login('Проверьте логин, пароль и одноразовый код.'), 401);
        const next = randomToken();
        sessions.delete(token);
        sessions.set(next, { id, csrf: randomToken(), start: now, last: now });
        setCookie(next);
        return redirect(res, '/');
      } finally {
        client?.release();
        checking--;
      }
    }
    if (!session) return redirect(res, '/login');
    if (
      post &&
      (req.headers.origin !== origin || session.csrf !== (upload ? req.headers['x-csrf-token'] : form.csrf))
    )
      throw new Problem(403, 'Обновите страницу для повторной отправки.');
    const client = await pool.connect();
    try {
      const {
        rows: [user],
      } = await client.query('SELECT id,login_key,roles,permissions FROM backoffice.staff WHERE id=$1', [
        session.id,
      ]);
      if (!user || (post && path === '/logout')) {
        sessions.delete(token);
        setCookie('');
        if (user) await audit(client, user.id, 'logout');
        return redirect(res, '/login');
      }
      session.last = now;
      user.csrf = session.csrf;
      requireRight(user, 'catalog_read');
      if (upload) {
        requireRight(user, 'catalog_edit');
        if (!/^\/products\/[a-z0-9_-]+$/.test(path)) throw new Problem(404, 'Карточка не найдена.');
        if (uploading >= 2) throw new Problem(429, 'Сервер обрабатывает фотографии. Повторите через минуту.');
        uploading++;
        try {
          const { fields, files } = await uploadForm(req);
          if (fields.csrf !== session.csrf) throw new Problem(403, 'Войдите снова.');
          const gallery = await prepareGallery(fields.gallery, files);
          delete fields.gallery;
          const location = await save(client, user, path, fields, gallery);
          return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ location }));
        } finally {
          uploading--;
        }
      }
      const image = path.match(photoRoute);
      if (!post && image) return await sendPhoto(client, res, image, false);
      if (post) return redirect(res, await save(client, user, path, form));
      const saved = url.searchParams.get('saved') === '1';
      if (path === '/') return html(res, view.list(user, await catalog(client), url.searchParams));
      if (path === '/categories') return html(res, view.groups(user, await categories(client), saved));
      if (path === '/new') {
        requireRight(user, 'catalog_edit');
        return html(res, view.create(user));
      }
      if (path === '/events') {
        requireRight(user, 'audit_read');
        const result = await client.query('SELECT * FROM backoffice.events ORDER BY id DESC LIMIT 100');
        return html(res, view.history(user, result.rows));
      }
      if (/^\/products\/[a-z0-9_-]+$/.test(path)) {
        const item = await product(client, path.split('/')[2]);
        return html(res, view.editor(user, item, await categories(client), saved));
      }
      throw new Problem(404, 'Страница не найдена.');
    } finally {
      client.release();
    }
  }
  const server = createServer({ requestTimeout: 60000, headersTimeout: 5000 }, (req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent) return res.destroy();
      if (error instanceof Problem) return html(res, view.errorView(error.message), error.status);
      if (error.code === '23505')
        return html(res, view.errorView('Такой код или артикул уже используется.'), 409);
      console.error('Admin request failed', error.code || error.name);
      html(res, view.errorView('Не удалось выполнить запрос. Повторите позже.'), 500);
    });
  });
  server.once('close', () => {
    sessions.clear();
    void pool.end();
  });
  return server;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await adminServer(process.env.ADMIN_DATABASE_URL, encryptionKey(process.env.ADMIN_MFA_KEY));
  server.listen(8081, '127.0.0.1', () => console.log('http://127.0.0.1:8081/'));
}
