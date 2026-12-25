import { createHmac } from 'node:crypto';
import pg from 'pg';
import { normalizeIndianPhone } from '@/modules/identity/phone.js';

/**
 * "Lost device?" on the console login (Figma CON-01): removes a staff member's authenticator, so
 * their next login shows the QR code again. Also ends the 8-hour check on their open logins.
 * Run by the team lead with the owner (migration) connection; the API cannot do this.
 *
 *   npm run ops:reset-mfa -- 98XXXXXXXX
 */
const phone = normalizeIndianPhone(process.argv[2] ?? '');
if (!phone) {
  console.error('Usage: npm run ops:reset-mfa -- <10-digit mobile number>');
  process.exit(1);
}
const pepper = process.env.PHONE_HASH_PEPPER;
if (!pepper) {
  console.error('PHONE_HASH_PEPPER is not set in .env');
  process.exit(1);
}

const client = new pg.Client({
  connectionString: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL,
});
await client.connect();

try {
  const hash = createHmac('sha256', pepper).update(phone).digest();
  const { rows } = await client.query<{ id: string }>(
    `SELECT u.id FROM users u JOIN staff s ON s.user_id = u.id AND s.ended_at IS NULL
     WHERE u.phone_hash = $1 AND u.deleted_at IS NULL`,
    [hash],
  );
  const id = rows[0]?.id;
  if (!id) {
    console.error('No Padosi team member with this number.');
    process.exitCode = 1;
  } else {
    await client.query('BEGIN');
    await client.query('DELETE FROM staff_mfa WHERE user_id = $1', [id]);
    await client.query('UPDATE sessions SET mfa_until = NULL WHERE user_id = $1', [id]);
    await client.query(
      `INSERT INTO audit_log (id, actor_id, actor_type, action, target_type, target_id)
       VALUES (gen_random_uuid(), NULL, 'system', 'staff.mfa_reset', 'user', $1)`,
      [id],
    );
    await client.query('COMMIT');
    console.log('Authenticator removed. Their next console login shows the QR code again.');
  }
} catch (err) {
  await client.query('ROLLBACK').catch(() => {});
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
