// Локальный предпросмотр. Здесь нет приёма платежей и записи персональных данных.
import { storefront, linkHome } from './storefront.js';
import { createServer } from 'node:http';
import { readFile, open } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { extname } from 'node:path';
import { quote, InvalidCart } from '../js/store/quote.js';

const page = (await readFile(new URL('../index.html', import.meta.url), 'utf8')).replace(
  '</head>',
  '<meta name="store-api" content="local"></head>'
);
const MAX_BYTES = 16 * 1024;
const types = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4',
};

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function estimate(req, res, catalog) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return json(res, 405, { error: 'method_not_allowed' });
  }
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return json(res, 415, { error: 'expected_json' });
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BYTES) {
      res.setHeader('Connection', 'close');
      return json(res, 413, { error: 'request_too_large' });
    }
    chunks.push(chunk);
  }
  try {
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return json(res, 200, catalog ? await catalog.estimate(payload) : quote(payload));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof InvalidCart) {
      return json(res, 400, { error: 'invalid_cart' });
    }
    throw error;
  }
}

// Разрешены только файлы витрины. Сервер, тесты и конфигурация закрыты.
async function serveFile(req, res, path) {
  if (
    !/^\/(?:js\/(?:store\/)?[a-z-]+\.js|styles\/[a-z-]+\.css|assets\/[\w-]+\.(?:webp|jpg|png|mp4))$/.test(
      path
    )
  ) {
    res.writeHead(404).end();
    return;
  }
  const file = await open(new URL('..' + path, import.meta.url), 'r');
  try {
    const { size } = await file.stat();
    let start = 0;
    let end = size - 1;
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
    if (range) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(end, Number(range[2]));
      if (start > end) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
        return;
      }
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    res.writeHead(range ? 206 : 200, {
      'Content-Type': types[extname(path)],
      'Content-Length': end - start + 1,
      'Accept-Ranges': 'bytes',
    });
    if (req.method === 'HEAD') res.end();
    else await pipeline(file.createReadStream({ start, end, autoClose: false }), res);
  } finally {
    await file.close();
  }
}

async function route(req, res, catalog) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "base-uri 'none'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "style-src 'self' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "form-action 'self' https://mebelsibiri.com",
    ].join('; ')
  );
  const port = req.socket.localPort;
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) {
    return res.writeHead(403).end();
  }
  const path = req.url.split('?')[0];
  if (path === '/api/quote') {
    if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) {
      return res.writeHead(403).end();
    }
    return estimate(req, res, catalog);
  }
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
  if (catalog && path.startsWith('/photos/')) {
    const { photoRoute } = await import('./photos.js');
    const match = path.match(photoRoute);
    if (match) return catalog.photo(res, match);
  }
  const product = path.match(/^\/product\/([a-z0-9_-]{1,80})\/?$/);
  if (catalog && (product || path === '/catalog' || path === '/catalog/'))
    return storefront(res, catalog, product?.[1]);
  if (path === '/api/cards' && catalog) return json(res, 200, await catalog.cards());
  if (path === '/api/offers' && catalog) return json(res, 200, await catalog.offers());
  if (path === '/' || path === '/index.html') {
    res
      .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      .end(
        catalog
          ? linkHome(page).replace('name="store-api" content="local"', 'name="store-api" content="postgres"')
          : page
      );
    return;
  }
  return serveFile(req, res, path);
}

export function previewServer(catalog) {
  return createServer({ headersTimeout: 5000, requestTimeout: 10000 }, (req, res) => {
    route(req, res, catalog).catch((error) => {
      if (res.headersSent) res.destroy();
      else res.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let catalog;
  if (process.env.STORE_DATABASE_URL) {
    const { connectCatalog } = await import('./catalog-db.js');
    catalog = await connectCatalog(process.env.STORE_DATABASE_URL);
  }
  previewServer(catalog).listen(8080, '127.0.0.1', () => console.log('http://127.0.0.1:8080/'));
}
