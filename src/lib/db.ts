import pg from "pg";

// Keep DATE as a plain string. NUMERIC already arrives as a string, so no money passes through floats.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);

const g = globalThis as unknown as { loanPool?: pg.Pool };
export function pool(): pg.Pool {
  if (!g.loanPool) {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
    g.loanPool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
  }
  return g.loanPool;
}

export type Tx = Pick<pg.PoolClient, "query">;
type Row = Record<string, any>;

export async function many<T = Row>(sql: string, params: unknown[] = [], tx: Tx = pool()): Promise<T[]> {
  return (await tx.query(sql, params)).rows as T[];
}
export async function one<T = Row>(sql: string, params: unknown[] = [], tx: Tx = pool()): Promise<T | undefined> {
  return (await many<T>(sql, params, tx))[0];
}

export async function inTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
