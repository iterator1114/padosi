import { createHmac } from 'node:crypto';
import pg from 'pg';
import { normalizeIndianPhone } from '@/modules/identity/phone.js';

/**
 * Testing only: puts a user on the Padosi team (ops), so they can use the document review queue
 * (GET /v1/admin/verification-documents). The user must have logged in once.
 *
 *   npm run dev:make-ops -- 98XXXXXXXX
 *   npm run dev:make-ops -- 98XXXXXXXX --remove
 */
if (!['local', 'dev'].includes(process.env.APP_ENV ?? 'local')) {
  console.error('dev:make-ops only runs with APP_ENV=local or dev');
  process.exit(1);
}

const phone = normalizeIndianPhone(process.argv[2] ?? '');
const remove = process.argv.includes('--remove');
if (!phone) {
  console.error('Usage: npm run dev:make-ops -- <10-digit mobile number> [--remove]');
  process.exit(1);
}
const pepper = process.env.PHONE_HASH_PEPPER;
if (!pepper) {
  console.error('PHONE_HASH_PEPPER is not set in .env');
  process.exit(1);
}

// The app role cannot write `staff`; this uses the migration (owner) connection.
const client = new pg.Client({
  connectionString: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL,
});
await client.connect();

try {
  const hash = createHmac('sha256', pepper).update(phone).digest();
  const { rows } = await client.query<{ id: string }>(
    'SELECT id FROM users WHERE phone_hash = $1 AND deleted_at IS NULL',
    [hash],
  );
  if (!rows[0]) {
    console.error('No user with this number. Log in once in the app first.');
    process.exitCode = 1;
  } else if (remove) {
    await client.query('UPDATE staff SET ended_at = now() WHERE user_id = $1 AND ended_at IS NULL', [
      rows[0].id,
    ]);
    console.log('Removed from the Padosi team.');
  } else {
    await client.query(
      `INSERT INTO staff (user_id, role) VALUES ($1, 'ops')
       ON CONFLICT (user_id) DO UPDATE SET ended_at = NULL, role = 'ops'`,
      [rows[0].id],
    );
    console.log(
      'Padosi team (ops) now. No new login needed; the console asks to set up an authenticator app first.',
    );
  }
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
