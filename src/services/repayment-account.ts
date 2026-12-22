import type { z } from "zod";
import { audit } from "../lib/audit";
import { decrypt, encrypt } from "../lib/crypto";
import { inTx, one } from "../lib/db";
import type { repaymentAccountInput } from "../lib/validation";
import { requireAdmin, type Actor } from "./accounts";

/** Where borrowers send repayments. Show it only to the administrator and to borrowers with an active loan. */
export async function repaymentAccount(): Promise<{ name: string; number: string; hasQr: boolean } | null> {
  const r = await one<{ account_name: string; gcash_number_enc: string; gcash_qr_enc: string | null }>("SELECT * FROM repayment_account");
  return r ? { name: r.account_name, number: decrypt(r.gcash_number_enc), hasQr: r.gcash_qr_enc !== null } : null;
}

export async function saveRepaymentAccount(actor: Actor, input: z.infer<typeof repaymentAccountInput>) {
  requireAdmin(actor);
  await inTx(async (tx) => {
    await tx.query(`INSERT INTO repayment_account (account_name, gcash_number_enc) VALUES ($1,$2)
      ON CONFLICT (only_row) DO UPDATE SET account_name=EXCLUDED.account_name, gcash_number_enc=EXCLUDED.gcash_number_enc`, [input.name, encrypt(input.gcash)]);
    await audit(tx, actor.id, "repayment_account.changed", "repayment_account", "gcash", undefined, { name: input.name, gcash_last4: input.gcash.slice(-4) });
  });
}
