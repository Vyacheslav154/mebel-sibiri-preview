import pg from 'pg';
import { migrate, seed } from './setup.js';

const connectionString = process.env.MIGRATION_DATABASE_URL;
const command = process.argv[2];
if (!connectionString || !['migrate','seed'].includes(command)) {
  throw Error('Specify MIGRATION_DATABASE_URL and migrate or seed');
}
const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
try {
  await client.connect();
  const result = await (command === 'migrate' ? migrate : seed)(client);
  console.log(command, result);
} catch (error) {
  // Не выводим строку подключения, содержимое запросов и параметры.
  console.error(command, error.code || 'failed', error.routine || '', error.position || '');
  process.exitCode = 1;
} finally {
  await client.end();
}
