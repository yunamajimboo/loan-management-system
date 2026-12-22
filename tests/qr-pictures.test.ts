import { afterAll, beforeAll, expect, it } from "vitest";
import QRCode from "qrcode";
import sharp from "sharp";
import { one, pool } from "../src/lib/db";
import { createAdmin, registerBorrower, type Actor } from "../src/services/accounts";
import { borrowerQr, repaymentQr, saveBorrowerQr, saveRepaymentQr } from "../src/services/qr-pictures";
import { saveRepaymentAccount } from "../src/services/repayment-account";
import { freshDatabase } from "./setup-db";

let admin: Actor, ana: Actor, ben: Actor, code: Buffer;
beforeAll(async () => {
  await freshDatabase("test_qr");
  const mk = async (n: string): Promise<Actor> => ({ id: await registerBorrower({ email: `${n}@example.com`, fullName: n, mobile: "09000000000", password: "x".repeat(12) }), role: "borrower", email: "" });
  admin = { id: await createAdmin("a@example.com", "x".repeat(12)), role: "admin", email: "" };
  [ana, ben] = [await mk("ana"), await mk("ben")];
  code = await QRCode.toBuffer("made-up QR for tests", { width: 600 });
});
afterAll(() => pool().end());
const file = (b: Buffer | string) => new Blob([typeof b === "string" ? b : new Uint8Array(b)]);

it("stores a clean, encrypted copy that only the borrower and administrator can open", async () => {
  const photo = await sharp(code).jpeg().withExif({ IFD0: { Copyright: "SECRET-PLACE" } }).toBuffer();
  expect(photo.includes("SECRET-PLACE")).toBe(true);
  await saveBorrowerQr(ana, file(photo));
  const saved = (await borrowerQr(ana, ana.id))!;
  expect((await sharp(saved).metadata()).format).toBe("png");
  expect(saved.includes("SECRET-PLACE")).toBe(false);
  expect(await borrowerQr(admin, ana.id)).toEqual(saved);
  expect(await borrowerQr(ben, ana.id)).toBeNull();
  expect((await one("SELECT gcash_qr_enc e FROM borrower_profiles WHERE user_id=$1", [ana.id]))!.e).toMatch(/^v1\./);
});

it("refuses files that are not a picture of a QR code", async () => {
  const blank = await sharp({ create: { width: 300, height: 300, channels: 3, background: "#abc" } }).png().toBuffer();
  await expect(saveBorrowerQr(ana, file(blank))).rejects.toThrow("No readable QR");
  await expect(saveBorrowerQr(ana, file("<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>"))).rejects.toThrow("could not be opened");
  await expect(saveBorrowerQr(ana, file("hello"))).rejects.toThrow("could not be opened");
  await expect(saveBorrowerQr(ana, file(Buffer.alloc(5 * 1024 * 1024 + 1)))).rejects.toThrow("too large");
  await expect(saveBorrowerQr(ana, null)).rejects.toThrow("Choose");
});

it("shows the repayment QR only to the administrator and borrowers with an active loan", async () => {
  await expect(saveRepaymentQr(ana, file(code))).rejects.toThrow("Only the administrator");
  await expect(saveRepaymentQr(admin, file(code))).rejects.toThrow("number first");
  await saveRepaymentAccount(admin, { name: "Owner", gcash: "09000000000" });
  await saveRepaymentQr(admin, file(code));
  expect(await repaymentQr(admin)).not.toBeNull();
  expect(await repaymentQr(ana)).toBeNull();
});
