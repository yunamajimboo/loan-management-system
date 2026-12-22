import { decrypt } from "../lib/crypto";
import { one } from "../lib/db";

/** A borrower's own details, including their GCash number. Only for showing to that borrower. */
export async function ownProfile(userId: string) {
  const p = await one<{ full_name: string; mobile: string; address: string; gcash_number_enc: string | null }>("SELECT * FROM borrower_profiles WHERE user_id=$1", [userId]);
  return p && { full_name: p.full_name, mobile: p.mobile, address: p.address, gcash: p.gcash_number_enc ? decrypt(p.gcash_number_enc) : undefined };
}
