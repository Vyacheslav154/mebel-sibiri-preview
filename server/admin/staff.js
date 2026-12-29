// Создание доступно только оператору базы в интерактивном терминале.
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import pg from 'pg';
import { provision, encryptionKey } from './auth.js';

const [login, role] = process.argv.slice(2);
const connectionString = process.env.MIGRATION_DATABASE_URL;
if (!connectionString || !process.stdin.isTTY || !process.stdout.isTTY || !login || !role) {
  throw Error('Use an interactive terminal: npm run staff -- login director|editor|pricing');
}
const key = encryptionKey(process.env.ADMIN_MFA_KEY);
const client = new pg.Client({ connectionString });
const silent = new Writable({
  write(chunk, encoding, done) {
    done();
  },
});
const input = createInterface({ input: process.stdin, output: silent, terminal: true, historySize: 0 });
try {
  console.log('Введите пароль от 14 до 256 символов. Ввод скрыт.');
  const password = await input.question('');
  console.log('Повторите пароль.');
  if (password !== (await input.question(''))) throw Error();
  await client.connect();
  const secret = await provision(client, key, login, password, role);
  console.log('Добавьте секрет в приложение-аутентификатор (TOTP, SHA-1, 6 цифр, 30 секунд).');
  console.log(secret);
  console.log('Закройте терминал после добавления. Не передавайте этот ключ другим.');
} catch (error) {
  console.error(
    error.code === '23505' ? 'Логин занят.' : 'Проверьте параметры, пароль и подключение к базе.'
  );
  process.exitCode = 1;
} finally {
  input.close();
  await client.end();
}
