import { sendPhoto } from './photos.js';
import pg from 'pg';
import { quote, validateItems } from '../js/store/quote.js';

export async function connectCatalog(connectionString) {
  if (!connectionString) throw Error('Missing storefront connection');
  const pool = new pg.Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 3000,
    statement_timeout: 3000,
    idleTimeoutMillis: 10000,
  });
  pool.on('error', () => console.error('Lost idle storefront connection'));
  try {
    const { rows } = await pool.query(`
      SELECT has_schema_privilege('shop','USAGE') OR has_schema_privilege('vault','USAGE')
        OR has_schema_privilege('inventory','USAGE') OR has_schema_privilege('integration','USAGE')
        AS privileged`);
    if (rows[0].privileged) throw Error('Use a restricted storefront role');
    await pool.query('SELECT variant_code, price_kopecks FROM storefront.offers LIMIT 0');
  } catch {
    await pool.end();
    throw Error('Check STORE_DATABASE_URL, migrations and storefront permissions');
  }
  async function offers(ids = null) {
    const { rows } = await pool.query(
      `
      SELECT variant_code, price_kopecks FROM storefront.offers
      WHERE $1::text[] IS NULL OR variant_code = ANY($1::text[])`,
      [ids]
    );
    return rows.map((row) => ({
      variantId: row.variant_code,
      unitKopecks: row.price_kopecks === null ? null : Number(row.price_kopecks),
    }));
  }
  return {
    offers,
    photo: (res, match) => sendPhoto(pool, res, match, true),
    async cards() {
      const { rows } = await pool.query(`
        SELECT * FROM storefront.cards ORDER BY product_code, variant_code`);
      return rows.map((row) => ({
        modelId: row.product_code,
        title: row.title,
        variantId: row.variant_code,
        label: row.label,
        description: row.description,
        category: row.category,
        specs: row.specs || [],
        photos: row.photos,
        sku: row.sku,
        upholstery: row.upholstery,
        colour: row.colour,
        swatch: row.swatch,
        unitKopecks: row.price_kopecks === null ? null : Number(row.price_kopecks),
      }));
    },
    async estimate(items) {
      validateItems(items);
      const data = await offers(items.map((item) => item.variantId));
      const prices = new Map(data.map((row) => [row.variantId, row.unitKopecks]));
      return quote(items, (id) => prices.get(id));
    },
    close: () => pool.end(),
  };
}
