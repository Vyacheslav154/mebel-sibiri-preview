import sharp from 'sharp';

export const maxPhotos = 12;
const maxFile = 10 * 1024 * 1024;
const formats = new Set(['jpeg', 'png', 'webp']);

export async function encodePhoto(buffer) {
  if (!buffer.length || buffer.length > maxFile) throw Error('Photo size');
  const source = sharp(buffer, { limitInputPixels: 40000000, failOn: 'warning', pages: 1 });
  const metadata = await source.metadata();
  if (!formats.has(metadata.format) || (metadata.pages || 1) !== 1) throw Error('Photo format');
  // Декодируем изображение заново, учитываем ориентацию и не переносим EXIF.
  const { data, info } = await source
    .rotate()
    .resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 86 })
    .toBuffer({ resolveWithObject: true });
  const thumb = await sharp(data)
    .resize(480, 480, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
  if (data.length > 5242880 || thumb.length > 524288) throw Error('Encoded photo size');
  return { data, thumb, width: info.width, height: info.height };
}

export async function insertPhoto(client, productId, position, photo, alt, variantId = null) {
  const {
    rows: [row],
  } = await client.query(
    `INSERT INTO shop.media(product_id,kind,position,object_key,alt,photo_variant_id)
    VALUES($1,'image',$2,gen_random_uuid()::text||'.webp',$3,$4) RETURNING id`,
    [productId, position, alt, variantId]
  );
  await client.query(
    `INSERT INTO shop.photo_data(media_id,original_webp,thumb_webp,width,height)
    VALUES($1,$2,$3,$4,$5)`,
    [row.id, photo.data, photo.thumb, photo.width, photo.height]
  );
  return row.id;
}

export const photoRoute = /^\/photos\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(-small)?\.webp$/;
export async function sendPhoto(db, res, match, publicOnly) {
  const column = match[2] ? 'thumb_webp' : 'original_webp';
  const sql = publicOnly
    ? `SELECT ${column} AS bytes FROM storefront.photos WHERE id=$1`
    : `SELECT ${column} AS bytes FROM shop.photo_data WHERE media_id=$1`;
  const {
    rows: [row],
  } = await db.query(sql, [match[1]]);
  if (!row) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': row.bytes.length }).end(row.bytes);
}
