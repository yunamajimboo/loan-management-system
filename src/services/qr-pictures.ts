import jsQR from "jsqr";
import sharp from "sharp";
import { audit } from "../lib/audit";
import { decrypt, encrypt } from "../lib/crypto";
import { inTx, one } from "../lib/db";
import { UserError } from "../lib/errors";
import { requireAdmin, type Actor } from "./accounts";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_SIDE = 1400;

/**
 * Check that an upload is a picture with a readable QR code, and store a clean copy.
 * The copy drops hidden details such as where a photo was taken. The code itself is never changed or generated.
 */
export async function cleanQrPicture(file: unknown): Promise<string> {
  if (!(file instanceof Blob) || file.size === 0) throw new UserError("Choose the QR picture you saved from GCash.");
  if (file.size > MAX_UPLOAD_BYTES) throw new UserError("This picture is too large. Use one smaller than 5 MB.");
  let png: Buffer, pixels: { data: Buffer; info: { width: number; height: number } };
  try {
    const picture = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 50_000_000, failOn: "error" });
    const { format } = await picture.metadata();
    if (!["png", "jpeg", "webp"].includes(format ?? "")) throw new Error(`unsupported format ${format}`);
    png = await picture.rotate().resize(MAX_SIDE, MAX_SIDE, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).png().toBuffer();
    pixels = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  } catch {
    throw new UserError("This file could not be opened as a picture. Use a PNG or JPEG.");
  }
  const { data, info } = pixels;
  if (!jsQR(new Uint8ClampedArray(data), info.width, info.height)) {
    throw new UserError("No readable QR code was found in this picture. Save the QR from GCash again and upload that picture without cropping it.");
  }
  return encrypt(png.toString("base64"));
}
const open = (stored: string) => Buffer.from(decrypt(stored), "base64");

export async function saveBorrowerQr(actor: Actor, file: unknown) {
  if (actor.role !== "borrower") throw new UserError("Only borrowers can do this.");
  const picture = await cleanQrPicture(file);
  await inTx(async (tx) => {
    await tx.query("UPDATE borrower_profiles SET gcash_qr_enc=$2 WHERE user_id=$1", [actor.id, picture]);
    await audit(tx, actor.id, "profile.qr_changed", "user", actor.id);
  });
}

export async function saveRepaymentQr(actor: Actor, file: unknown) {
  requireAdmin(actor);
  const picture = await cleanQrPicture(file);
  await inTx(async (tx) => {
    if (!(await one("UPDATE repayment_account SET gcash_qr_enc=$1 RETURNING 1", [picture], tx))) throw new UserError("Save your GCash number first, then add the QR picture.");
    await audit(tx, actor.id, "repayment_account.qr_changed", "repayment_account", "gcash");
  });
}

/** A borrower's QR, for that borrower or the administrator. Null when absent or not allowed. */
export async function borrowerQr(actor: Actor, borrowerId: string): Promise<Buffer | null> {
  if (actor.role !== "admin" && actor.id !== borrowerId) return null;
  const r = await one<{ qr: string | null }>("SELECT gcash_qr_enc qr FROM borrower_profiles WHERE user_id=$1", [borrowerId]);
  return r?.qr ? open(r.qr) : null;
}

/** The QR for repayments, for the administrator and for borrowers with an active loan. */
export async function repaymentQr(actor: Actor): Promise<Buffer | null> {
  if (actor.role !== "admin" && !(await one("SELECT 1 FROM loans WHERE borrower_id=$1 AND status='active'", [actor.id]))) return null;
  const r = await one<{ qr: string | null }>("SELECT gcash_qr_enc qr FROM repayment_account");
  return r?.qr ? open(r.qr) : null;
}

export const hasBorrowerQr = async (id: string) => Boolean(await one("SELECT 1 FROM borrower_profiles WHERE user_id=$1 AND gcash_qr_enc IS NOT NULL", [id]));
