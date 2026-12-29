import { createHash, randomUUID } from 'node:crypto';
import { transaction } from '../../db/transaction.js';
import { audit } from './auth.js';

export const states = { draft: 'Черновик', published: 'Опубликован', hidden: 'Скрыт' };
export const allowed = (user, right) => user.permissions.includes(right);
export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function requireRight(user, right) {
  if (!allowed(user, right)) throw new Problem(403, 'Недостаточно прав для этого действия.');
}
const invalid = (message) => {
  throw new Problem(400, message);
};
function field(value, max, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    invalid('Проверьте обязательные поля и длину текста.');
  }
  return value.trim().replaceAll('\r\n', '\n');
}
function price(value) {
  if (value === '') return null;
  if (!/^\d{1,10}([.,]\d{1,2})?$/.test(value)) invalid('Введите цену в рублях с точностью до копейки.');
  const [whole, cents = ''] = value.split(/[.,]/);
  const number = Number(whole) * 100 + Number(cents.padEnd(2, '0'));
  if (!number) invalid('Введите положительную цену или оставьте поле пустым.');
  return String(number);
}
export async function categories(client) {
  return (
    await client.query(`SELECT c.id,c.title,count(p.id) AS amount FROM shop.category c
    LEFT JOIN shop.product p ON p.category_id=c.id AND p.deleted_at IS NULL
    GROUP BY c.id ORDER BY c.title`)
  ).rows;
}
export async function catalog(client) {
  return (
    await client.query(`SELECT p.code,p.title,p.visibility,c.title AS category,
    p.publish_at>now() AS scheduled, count(v.id) AS variants,
    min(v.price_kopecks) AS price, string_agg(v.sku,' ') AS skus
    FROM shop.product p LEFT JOIN shop.category c ON c.id=p.category_id
    LEFT JOIN shop.variant v ON v.product_id=p.id
    WHERE p.deleted_at IS NULL GROUP BY p.id,c.title
    ORDER BY (p.code='boston7') DESC,p.title,p.code`)
  ).rows;
}
export async function product(client, code, lock = false) {
  const {
    rows: [item],
  } = await client.query(
    `SELECT id,code,title,description,visibility,category_id,
    updated_at::text AS stamp FROM shop.product WHERE code=$1 AND deleted_at IS NULL
    ${lock ? 'FOR UPDATE' : ''}`,
    [code]
  );
  if (!item) throw new Problem(404, 'Карточка не найдена.');
  item.variants = (
    await client.query(
      `SELECT id,code,label,sku,price_kopecks,updated_at::text AS stamp
    FROM shop.variant WHERE product_id=$1 ORDER BY code ${lock ? 'FOR UPDATE' : ''}`,
      [item.id]
    )
  ).rows;
  item.revision = createHash('sha256').update(JSON.stringify(item)).digest('hex');
  return item;
}

async function edit(client, user, item, form) {
  const fields = new Set(['csrf', 'revision']);
  if (allowed(user, 'catalog_edit')) {
    for (const key of ['title', 'description', 'visibility', 'category']) fields.add(key);
    if (!Object.hasOwn(states, form.visibility)) invalid('Выберите статус.');
    const category = form.category || null;
    if (category && !(await categories(client)).some((c) => c.id === category))
      invalid('Категория не найдена.');
    const title = field(form.title, 160, true);
    const description = field(form.description, 5000);
    if (
      title !== item.title ||
      description !== item.description ||
      category !== item.category_id ||
      form.visibility !== item.visibility
    ) {
      await client.query(
        `UPDATE shop.product SET title=$2,description=$3,visibility=$4,category_id=$5
        WHERE id=$1`,
        [item.id, title, description, form.visibility, category]
      );
    }
  }
  for (const v of item.variants) {
    if (allowed(user, 'catalog_edit')) {
      fields.add('sku_' + v.code).add('label_' + v.code);
      const sku = field(form['sku_' + v.code], 80) || null;
      const label = field(form['label_' + v.code], 140);
      if (sku !== v.sku || label !== v.label) {
        await client.query('UPDATE shop.variant SET sku=$2,label=$3 WHERE id=$1', [v.id, sku, label]);
      }
    }
    if (allowed(user, 'price_edit')) {
      fields.add('price_' + v.code);
      const amount = price(field(form['price_' + v.code], 13));
      if (amount !== v.price_kopecks) {
        await client.query('UPDATE shop.variant SET price_kopecks=$2 WHERE id=$1', [v.id, amount]);
      }
    }
  }
  if (Object.keys(form).some((name) => !fields.has(name))) throw new Problem(403, 'Запрещённое поле.');
  await audit(client, user.id, 'edit_product', item.id);
}

export async function save(client, user, path, form) {
  if (path !== '/categories' && path !== '/new' && !/^\/products\/[a-z0-9_-]+(\/variant)?$/.test(path)) {
    throw new Problem(404, 'Страница не найдена.');
  }
  return transaction(client, async () => {
    await client.query("SELECT set_config('shop.actor_id',$1,true)", [user.id]);
    if (path === '/categories') {
      requireRight(user, 'catalog_edit');
      const title = field(form.title, 100, true);
      if ((await categories(client)).some((c) => c.title.toLowerCase() === title.toLowerCase())) {
        invalid('Такая категория уже есть.');
      }
      const {
        rows: [row],
      } = await client.query('INSERT INTO shop.category(code,title) VALUES ($1,$2) RETURNING id', [
        randomUUID(),
        title,
      ]);
      await audit(client, user.id, 'create_category', row.id);
      return '/categories?saved=1';
    }
    if (path === '/new') {
      requireRight(user, 'catalog_edit');
      const code = field(form.code, 64, true);
      if (!/^[a-z0-9][a-z0-9_-]*$/.test(code)) invalid('Проверьте код модели.');
      const {
        rows: [row],
      } = await client.query('INSERT INTO shop.product(code,title) VALUES ($1,$2) RETURNING id', [
        code,
        field(form.title, 160, true),
      ]);
      await client.query('INSERT INTO shop.variant(product_id,code,active) VALUES ($1,$2,true)', [
        row.id,
        code + '-standard',
      ]);
      await audit(client, user.id, 'create_product', row.id);
      return '/products/' + code + '?saved=1';
    }
    const item = await product(client, path.split('/')[2], true);
    if (item.revision !== form.revision) {
      throw new Problem(409, 'Карточка уже изменилась. Откройте её заново и проверьте данные.');
    }
    if (path.endsWith('/variant')) {
      requireRight(user, 'catalog_edit');
      const code = field(form.code, 80, true);
      if (!/^[a-z0-9][a-z0-9_-]*$/.test(code)) invalid('Проверьте код варианта.');
      await client.query('INSERT INTO shop.variant(product_id,code,label,active) VALUES ($1,$2,$3,true)', [
        item.id,
        code,
        field(form.label, 140, true),
      ]);
      await audit(client, user.id, 'add_variant', item.id);
    } else await edit(client, user, item, form);
    return '/products/' + item.code + '?saved=1';
  });
}
