import { sql } from 'drizzle-orm';
import type { Db, Tx } from './client.js';

export interface TenantContext {
  /** The signed-in user; RLS lets a user see their own memberships. */
  userId?: string | null;
  /** Colonies the user is a verified member of; RLS hides every other colony's rows. */
  nbhdIds: readonly string[];
}

/**
 * Sets the Postgres session variables read by the RLS policies, for this transaction only (SET LOCAL).
 * Even if a query forgets a `neighbourhood_id` filter, Postgres will not return another colony's rows.
 */
export async function setTenant(tx: Tx, ctx: TenantContext): Promise<void> {
  const nbhds = `{${ctx.nbhdIds.join(',')}}`;
  await tx.execute(
    sql`select set_config('app.user_id', ${ctx.userId ?? ''}, true), set_config('app.nbhd_ids', ${nbhds}, true)`,
  );
}

/** One service call = one transaction. Data and its outbox event commit together or not at all. */
export function withTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(fn);
}

export function withTenantTx<T>(db: Db, ctx: TenantContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await setTenant(tx, ctx);
    return fn(tx);
  });
}
