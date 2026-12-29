import { randomBytes, scrypt, timingSafeEqual, createCipheriv, createDecipheriv } from 'node:crypto';
import { promisify } from 'node:util';
import { TOTP, Secret } from 'otpauth';
import { transaction } from '../../db/transaction.js';

export function encryptionKey(value) {
  if (!/^[a-f0-9]{64}$/i.test(value ?? '')) throw Error('Set ADMIN_MFA_KEY to 32 random bytes in hex');
  return Buffer.from(value, 'hex');
}

const derive = promisify(scrypt);
const hash = (password, salt) =>
  derive(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 });
export const normalize = (login) => login.trim().toLowerCase();
export const randomToken = () => randomBytes(32).toString('base64url');

export async function provision(client, key, login, password, role) {
  login = normalize(login);
  if (
    !/^[a-z0-9._@-]{3,80}$/.test(login) ||
    !['director', 'editor', 'pricing'].includes(role) ||
    password.trim().length < 14 ||
    password.length > 256
  )
    throw Error('Invalid staff details');
  const salt = randomBytes(16);
  const digest = await hash(password, salt);
  const encoded = ['scrypt1', salt.toString('hex'), digest.toString('hex')].join('$');
  const secret = new Secret({ size: 20 });
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(login));
  const data = Buffer.concat([cipher.update(secret.base32, 'utf8'), cipher.final()]);
  const sealed = Buffer.concat([nonce, cipher.getAuthTag(), data]);
  await transaction(client, async () => {
    const account = await client.query(
      `INSERT INTO vault.account(login_key,password_hash,mfa_secret_encrypted)
      VALUES ($1,$2,$3) RETURNING id`,
      [login, encoded, sealed]
    );
    const staff = await client.query(
      'INSERT INTO shop.staff(account_id,active) VALUES ($1,true) RETURNING id',
      [account.rows[0].id]
    );
    await client.query('INSERT INTO shop.staff_role(staff_id,role_code) VALUES ($1,$2)', [
      staff.rows[0].id,
      role,
    ]);
  });
  return secret.base32;
}

export async function audit(client, staffId, action, entityId = staffId) {
  await client.query('INSERT INTO shop.audit(staff_id,action,entity_id) VALUES ($1,$2,$3)', [
    staffId,
    action,
    entityId,
  ]);
}

export async function authenticate(client, key, { login = '', password = '', otp = '' }) {
  if (password.length > 256 || login.length > 80 || !/^\d{6}$/.test(otp)) return null;
  const {
    rows: [user],
  } = await client.query('SELECT * FROM backoffice.staff WHERE login_key=$1', [normalize(login)]);
  const [version, salt, digest] = user?.password_hash.split('$') ?? [];
  const computed = await hash(password, salt ? Buffer.from(salt, 'hex') : randomBytes(16));
  if (version !== 'scrypt1' || !timingSafeEqual(computed, Buffer.from(digest, 'hex'))) return null;
  const bytes = user.mfa_secret_encrypted;
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(user.login_key));
  cipher.setAuthTag(bytes.subarray(12, 28));
  const secret = Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString();
  const timestamp = Date.now();
  const delta = new TOTP({ secret }).validate({ token: otp, window: 1, timestamp });
  if (delta === null) return null;
  return transaction(client, async () => {
    const used = await client.query(
      `INSERT INTO backoffice.factor_use(staff_id,last_counter) VALUES ($1,$2)
      ON CONFLICT (staff_id) DO UPDATE SET last_counter=excluded.last_counter
      WHERE backoffice.factor_use.last_counter < excluded.last_counter`,
      [user.id, Math.floor(timestamp / 30000) + delta]
    );
    if (!used.rowCount) return null;
    await audit(client, user.id, 'login');
    return user.id;
  });
}
