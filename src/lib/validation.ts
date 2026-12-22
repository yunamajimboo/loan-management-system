import { z } from "zod";
import { D } from "./money";
import { isDate } from "./dates";

const text = (label: string, max = 200) => z.string({ error: `Enter ${label}.` }).trim().min(1, `Enter ${label}.`).max(max, `Shorten ${label} to ${max} characters.`);

/** Philippine mobile number in any common form, stored as 09XXXXXXXXX. */
const mobile = (label: string) =>
  z.string({ error: `Enter ${label}.` }).transform((v) => v.replace(/[\s()-]/g, "").replace(/^\+?63(?=9)/, "0"))
    .refine((v) => /^09\d{9}$/.test(v), `Enter ${label} as 11 digits starting with 09.`);

const amount = z.string({ error: "Enter an amount." }).trim().transform((v) => v.replace(/^₱|,/g, ""))
  .refine((v) => /^\d{1,11}(\.\d{1,2})?$/.test(v) && D(v).gt(0), "Enter an amount in pesos with up to two decimals.");

const percent = (label: string) => z.string({ error: `Enter ${label}.` }).trim()
  .refine((v) => /^\d{1,3}(\.\d{1,4})?$/.test(v) && D(v).lte(100), `Enter ${label} as a percentage from 0 to 100.`)
  .transform((v) => D(v).div(100).toString());

const days = (label: string) => z.coerce.number({ error: `Enter ${label}.` }).int(`${label} must be a whole number.`).min(1).max(365);

export const email = z.string({ error: "Enter your email address." }).trim().toLowerCase().max(200).pipe(z.email("Enter a valid email address."));

const profileFields = {
  fullName: text("your full name"),
  mobile: mobile("your mobile number"),
  address: text("your complete address", 500),
  gcash: mobile("your GCash number"),
};

export const registerInput = z.object({
  email, fullName: profileFields.fullName, mobile: profileFields.mobile,
  password: z.string().min(10, "Use at least 10 characters for your password.").max(200),
});
export const gcashInput = profileFields.gcash;
export const mockInput = z.object({
  balance: z.string().trim().transform((v) => v.replace(/^₱|,/g, "")).refine((v) => /^\d{1,11}(\.\d{1,2})?$/.test(v), "Enter the balance in pesos with up to two decimals."),
  next: z.enum(["success", "pending", "failed", "no_reply"]),
});
export const profileInput = z.object(profileFields);
export const applicationInput = z.object({
  ...profileFields, email,
  productId: z.uuid("Choose a loan product."),
  amount,
  purpose: text("the loan purpose", 500),
  installments: z.coerce.number({ error: "Choose a repayment term." }).int().min(1).max(120),
});
export const approvalInput = z.object({ amount, installments: z.coerce.number().int().min(1).max(120) });
const reference = text("the reference number", 100).transform((v) => v.toUpperCase().replace(/\s+/g, ""));
export const repaymentInput = z.object({
  loanId: z.uuid(), amount,
  method: z.enum(["gcash", "bank_transfer", "cash"], "Choose how the payment was made."),
  reference,
  paidOn: z.string().refine(isDate, "Enter the payment date."),
});
export const manualPayoutInput = z.object({ amount, reference, sentOn: z.string().refine(isDate, "Enter the date sent.") });
export const repaymentAccountInput = z.object({ name: text("the account name", 100), gcash: profileFields.gcash });
export const productInput = z.object({
  name: text("a product name", 100),
  minAmount: amount, maxAmount: amount,
  monthlyRate: percent("the monthly interest rate"),
  termOptions: z.string({ error: "Enter the number of installments." })
    .transform((v) => [...new Set(v.split(",").map((s) => Number(s.trim())))].sort((a, b) => a - b))
    .refine((v) => v.length > 0 && v.every((n) => Number.isInteger(n) && n >= 1 && n <= 120), "Enter installment counts from 1 to 120, separated by commas."),
  intervalDays: days("Days between payments"),
  penaltyRate: percent("the late penalty rate"),
  penaltyBase: z.enum(["overdue_amount", "remaining_principal"]),
  penaltyIntervalDays: days("Days between penalties"),
  active: z.string().optional().transform((v) => v === "on"),
}).refine((p) => D(p.maxAmount).gte(p.minAmount), "The maximum amount must be at least the minimum amount.");
export const reasonInput = text("a reason", 500);
