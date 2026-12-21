import pg from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Env } from '@/config/env.js';
import type { Logger } from '@/platform/logger.js';
import * as schema from './schema.js';

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Repos accept either, so the caller decides the transaction boundary. */
export type DbOrTx = Db | Tx;

export function createDb(
  env: Pick<Env, 'DATABASE_URL' | 'DATABASE_POOL_MAX' | 'DATABASE_STATEMENT_TIMEOUT_MS'>,
  log: Logger,
) {
  const pool = new pg.Pool({
    connectionString: env.DATABASE_URL,
    max: env.DATABASE_POOL_MAX,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    // A runaway query must never hold a connection forever.
    statement_timeout: env.DATABASE_STATEMENT_TIMEOUT_MS,
    application_name: 'padosi-backend',
  });
  pool.on('error', (err) => log.error({ err }, 'postgres pool error'));
  const db: Db = drizzle(pool, { schema });
  return { pool, db };
}
