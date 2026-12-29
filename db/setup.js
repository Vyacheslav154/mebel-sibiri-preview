import { transaction } from './transaction.js';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { models } from '../js/store/catalog.js';

const directory = new URL('./migrations/', import.meta.url);

export async function migrate(client) {
  const files = (await readdir(directory)).filter(name => /^\d{3}_[a-z_]+\.sql$/.test(name)).sort();
  return transaction(client, async () => {
    await client.query("SET LOCAL lock_timeout = '10s'");
    await client.query('SELECT pg_advisory_xact_lock(781361001)');
    await client.query(`
      CREATE SCHEMA IF NOT EXISTS migration;
      CREATE TABLE IF NOT EXISTS migration.history (
        name text PRIMARY KEY, digest text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const { rows } = await client.query('SELECT name, digest FROM migration.history ORDER BY name');
    if (rows.length > files.length) throw Error('Missing migration');
    const applied = [];
    for (const [i, file] of files.entries()) {
      if (Number(file.slice(0, 3)) !== i + 1) throw Error('Migration sequence: ' + file);
      const sql = (await readFile(new URL(file, directory), 'utf8')).replaceAll('\r\n', '\n');
      const digest = createHash('sha256').update(sql).digest('hex');
      if (rows[i]) {
        if (rows[i].name !== file || rows[i].digest !== digest) throw Error('Migration drift: ' + file);
        continue;
      }
      await client.query(sql);
      await client.query('INSERT INTO migration.history(name,digest) VALUES ($1,$2)', [file, digest]);
      applied.push(file);
    }
    return applied;
  });
}

// Добавляем только новые модели целиком. Существующие карточки не редактируем.
export async function seed(client) {
  return transaction(client, async () => {
    const added = [];
    for (const model of models) {
      const { rows } = await client.query(`
        INSERT INTO shop.product(code,title,visibility) VALUES ($1,$2,'published')
        ON CONFLICT (code) DO NOTHING RETURNING id`, [model.id, model.title]);
      if (!rows.length) continue;
      for (const variant of model.variants) {
        await client.query(`INSERT INTO shop.variant(product_id,code,label,active)
          VALUES ($1,$2,$3,true)`, [rows[0].id, variant.id, variant.label || '']);
      }
      added.push(model.id);
    }
    return added;
  });
}
