import type { z } from "zod";
import { audit } from "../lib/audit";
import { inTx, many, one } from "../lib/db";
import { isUniqueViolation, UserError } from "../lib/errors";
import type { productInput } from "../lib/validation";
import { requireAdmin, type Actor } from "./accounts";

export type Product = {
  id: string; name: string; min_amount: string; max_amount: string; monthly_rate: string; term_options: number[];
  interval_days: number; penalty_rate: string; penalty_base: string; penalty_interval_days: number; active: boolean;
};

export const listProducts = (activeOnly = false) =>
  many<Product>(`SELECT * FROM loan_products ${activeOnly ? "WHERE active" : ""} ORDER BY active DESC, name`);
export const getProduct = (id: string) => one<Product>("SELECT * FROM loan_products WHERE id=$1", [id]);

/** Create a product, or change one when id is given. Existing loans keep the terms they were approved with. */
export async function saveProduct(actor: Actor, id: string | null, p: z.infer<typeof productInput>) {
  requireAdmin(actor);
  const values = [p.name, p.minAmount, p.maxAmount, p.monthlyRate, p.termOptions, p.intervalDays, p.penaltyRate, p.penaltyBase, p.penaltyIntervalDays, p.active];
  try {
    await inTx(async (tx) => {
      const before = id ? await one<Product>("SELECT * FROM loan_products WHERE id=$1 FOR UPDATE", [id], tx) : undefined;
      if (id && !before) throw new UserError("Loan product not found.");
      const after = id
        ? await one<Product>(`UPDATE loan_products SET name=$1,min_amount=$2,max_amount=$3,monthly_rate=$4,term_options=$5,interval_days=$6,
            penalty_rate=$7,penalty_base=$8,penalty_interval_days=$9,active=$10 WHERE id=$11 RETURNING *`, [...values, id], tx)
        : await one<Product>(`INSERT INTO loan_products (name,min_amount,max_amount,monthly_rate,term_options,interval_days,penalty_rate,penalty_base,penalty_interval_days,active)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, values, tx);
      await audit(tx, actor.id, id ? "product.updated" : "product.created", "loan_product", after!.id, before, after);
    });
  } catch (e) {
    if (isUniqueViolation(e, "loan_products_name_key")) throw new UserError("Another loan product already has this name.");
    throw e;
  }
}
