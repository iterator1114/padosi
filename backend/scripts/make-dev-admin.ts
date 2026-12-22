import { createHmac } from 'node:crypto';
import pg from 'pg';
import { normalizeIndianPhone } from '@/modules/identity/phone.js';

/**
 * Testing only: makes a logged-in user a verified RWA admin of the colony they joined, as if verified
 * 40 days ago (so they can also vouch). Stands in for the Padosi team console until it exists.
 *
 *   npm run dev:make-admin -- 98XXXXXXXX
 *
 * The user must have logged in and joined a colony in the app first. Afterwards log in again
 * (or refresh the token) so the app sees the new role.
 */
if (!['local', 'dev'].includes(process.env.APP_ENV ?? 'local')) {
  console.error('dev:make-admin only runs with APP_ENV=local or dev');
  process.exit(1);
}

const phone = normalizeIndianPhone(process.argv[2] ?? '');
if (!phone) {
  console.error('Usage: npm run dev:make-admin -- <10-digit mobile number>');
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
  const { rows } = await client.query<{ id: string; status: string; label: string | null; colony: string }>(
    `UPDATE memberships m
     SET status = 'verified', admin_roles = '{secretary}',
         verification_method = coalesce(m.verification_method, 'founding'),
         verified_at = coalesce(m.verified_at, now() - interval '40 days')
     FROM users u
     WHERE u.id = m.user_id AND u.phone_hash = $1 AND u.deleted_at IS NULL
       AND m.status IN ('pending', 'verified')
     RETURNING m.id, m.status,
       (SELECT label FROM units WHERE id = m.unit_id) AS label,
       (SELECT p.name->>'en' FROM neighbourhoods n JOIN places p ON p.id = n.place_id
        WHERE n.id = m.neighbourhood_id) AS colony`,
    [hash],
  );
  if (rows.length === 0) {
    console.error('No pending or verified home for this number. Log in and join a colony in the app first.');
    process.exitCode = 1;
  } else {
    for (const r of rows)
      console.log(`RWA admin now: ${r.colony}, ${r.label ?? 'no flat'} (membership ${r.id})`);
    console.log('Log in again in the app (or refresh the token) to use it.');
  }
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
