import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

/**
 * Forward-only SQL migrations (TR-DB-09..11).
 * - Files: migrations/NNNN_name.sql, applied in order, each in its own transaction.
 * - An applied file must never change: a checksum mismatch stops the run.
 * - An advisory lock stops two deploys migrating at once; lock_timeout keeps migrations from blocking traffic.
 * Runs with MIGRATION_DATABASE_URL (table owner), not the app's restricted role.
 */
const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error('MIGRATION_DATABASE_URL or DATABASE_URL is required');
  process.exit(1);
}

const dir = path.resolve(process.cwd(), 'migrations');
const files = (await readdir(dir)).filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f)).sort();

const client = new pg.Client({ connectionString: url, application_name: 'padosi-migrate' });
await client.connect();

try {
  await client.query("SET lock_timeout = '3s'");
  await client.query('SELECT pg_advisory_lock(727274001)');
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);

  const { rows } = await client.query<{ version: string; checksum: string }>(
    'SELECT version, checksum FROM schema_migrations',
  );
  const applied = new Map(rows.map((r) => [r.version, r.checksum]));

  let ran = 0;
  for (const file of files) {
    const sql = await readFile(path.join(dir, file), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const prev = applied.get(file);
    if (prev) {
      if (prev !== checksum)
        throw new Error(`${file} was changed after it was applied. Add a new migration instead.`);
      continue;
    }
    const t = Date.now();
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)', [
        file,
        checksum,
      ]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw new Error(`${file} failed: ${(err as Error).message}`, { cause: err });
    }
    console.log(`applied ${file} (${Date.now() - t} ms)`);
    ran++;
  }
  console.log(ran ? `${ran} migration(s) applied` : 'database is up to date');
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await client.query('SELECT pg_advisory_unlock(727274001)').catch(() => undefined);
  await client.end();
}
