import { encodePhoto, insertPhoto, maxPhotos } from '../photos.js';
import { Problem } from './problem.js';

function invalid(message) {
  throw new Problem(400, message);
}
const maxBody = 32 * 1024 * 1024;
export async function uploadForm(req) {
  const size = Number(req.headers['content-length']);
  if (!Number.isSafeInteger(size) || size < 1 || size > maxBody)
    throw new Problem(413, 'На одно сохранение доступно 32 МБ.');
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maxBody) throw new Problem(413, 'Превышен размер запроса.');
    chunks.push(chunk);
  }
  let body;
  try {
    body = await new Response(Buffer.concat(chunks), {
      headers: { 'Content-Type': req.headers['content-type'] },
    }).formData();
  } catch {
    invalid('Неверный формат загрузки.');
  }
  const fields = Object.create(null),
    files = new Map();
  for (const [name, value] of body) {
    if (Object.hasOwn(fields, name) || files.has(name)) invalid('Повторяющееся поле.');
    if (typeof value === 'string') {
      if (value.length > 16000 || value.includes('\0')) invalid('Проверьте длину полей.');
      fields[name] = value;
    } else {
      if (
        files.size >= maxPhotos ||
        !/^image_[0-9]{1,2}$/.test(name) ||
        !value.size ||
        value.size > 10 * 1024 * 1024 ||
        !['image/jpeg', 'image/webp', 'image/png'].includes(value.type)
      )
        invalid('Нужны JPEG, PNG или WebP до 10 МБ каждый.');
      files.set(name, value);
    }
  }
  return { fields, files };
}

function parseList(value, limit) {
  let rows;
  try {
    rows = JSON.parse(value);
  } catch {
    invalid('Не удалось прочитать список.');
  }
  if (!Array.isArray(rows) || rows.length > limit) invalid('Превышен лимит записей.');
  return rows;
}
function text(value, max) {
  if (typeof value !== 'string' || value.length > max || value.includes('\0'))
    invalid('Проверьте текст характеристики или подписи.');
  return value.trim();
}
export function specs(value) {
  const names = new Set();
  return parseList(value, 30).map((pair) => {
    if (!Array.isArray(pair) || pair.length !== 2) invalid('Проверьте характеристики.');
    const key = text(pair[0], 60),
      label = text(pair[1], 200);
    if (!key || !label || names.has(key.toLowerCase()))
      invalid('Заполните обе колонки и уберите повторяющиеся характеристики.');
    names.add(key.toLowerCase());
    return [key, label];
  });
}
export async function prepareGallery(value, files) {
  const rows = parseList(value, maxPhotos);
  const photos = [];
  for (const [i, row] of rows.entries()) {
    if (!row || typeof row !== 'object') invalid('Проверьте галерею.');
    const photo = { alt: text(row.alt, 180), variant: text(row.variant, 80), id: text(row.id, 36) };
    if (!photo.id) {
      const name = 'image_' + i;
      const file = files.get(name);
      if (!file) invalid('Файл не получен.');
      try {
        photo.image = await encodePhoto(Buffer.from(await file.arrayBuffer()));
      } catch {
        invalid(
          'Не удалось прочитать снимок № ' + (i + 1) + '. Используйте статичный JPEG, PNG или WebP до 40 Мп.'
        );
      }
      files.delete(name);
    }
    photos.push(photo);
  }
  if (files.size) invalid('Есть снимки без позиции в галерее.');
  return photos;
}

export async function saveGallery(client, item, photos) {
  const remaining = new Map(item.photos.map((p) => [p.id, p]));
  for (const [index, row] of photos.entries()) {
    const variant = item.variants.find((v) => v.code === row.variant);
    if (row.variant && !variant) invalid('Исполнение не относится к этой модели.');
    if (row.id) {
      const previous = remaining.get(row.id);
      if (!previous) invalid('Снимок отсутствует или выбран дважды.');
      remaining.delete(row.id);
      if (previous.position !== index || previous.alt !== row.alt || previous.variant !== row.variant)
        await client.query(
          `UPDATE shop.media SET position=$3,alt=$4,photo_variant_id=$5
          WHERE id=$1 AND product_id=$2`,
          [row.id, item.id, index, row.alt, variant?.id]
        );
    } else await insertPhoto(client, item.id, index, row.image, row.alt, variant?.id);
  }
  for (const id of remaining.keys()) {
    await client.query('DELETE FROM shop.media WHERE id=$1 AND product_id=$2', [id, item.id]);
  }
}
