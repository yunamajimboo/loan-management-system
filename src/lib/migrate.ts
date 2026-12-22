import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { inTx, one } from "./db";

export async function migrate(dir = path.resolve("db/migrations")) {
  const applied: string[] = [];
  await inTx(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(727001)");
    await tx.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    for (const name of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
      if (await one("SELECT 1 FROM schema_migrations WHERE name=$1", [name], tx)) continue;
      await tx.query(await readFile(path.join(dir, name), "utf8"));
      await tx.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
      applied.push(name);
    }
  });
  return applied;
}
