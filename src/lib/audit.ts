import type { Tx } from "./db";

/** Record a change. Never pass secrets or full GCash numbers. A null actor means the system itself. */
export async function audit(
  tx: Tx, actorId: string | null, action: string, entity: string, entityId: string, before?: unknown, after?: unknown,
) {
  await tx.query(
    "INSERT INTO audit_log (actor_id, action, entity, entity_id, before, after) VALUES ($1,$2,$3,$4,$5,$6)",
    [actorId, action, entity, entityId, before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after)],
  );
}
