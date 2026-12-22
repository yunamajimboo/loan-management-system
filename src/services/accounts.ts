import { audit } from "../lib/audit";
import { encrypt, hashPassword, hashToken, newToken, verifyPassword } from "../lib/crypto";
import { inTx, many, one } from "../lib/db";
import { isUniqueViolation, UserError } from "../lib/errors";
import { profileInput, registerInput } from "../lib/validation";
import type { z } from "zod";

export type Actor = { id: string; role: "admin" | "borrower"; email: string };
/** Administrators can move money, so their sign-in ends sooner. */
export const SESSION_HOURS: Record<Actor["role"], number> = { admin: 12, borrower: 7 * 24 };
const MAX_FAILURES = 5;
/** Across everyone, so a public address cannot be used to flood the system with accounts. */
const MAX_REGISTRATIONS_PER_HOUR = 30;
// Checked when no account matches, so response time does not reveal which emails exist.
let dummyHash: Promise<string> | undefined;

export async function registerBorrower(input: z.infer<typeof registerInput>): Promise<string> {
  const recent = await one<{ n: number }>("SELECT count(*)::int n FROM users WHERE role='borrower' AND created_at > now() - interval '1 hour'");
  if (recent!.n >= MAX_REGISTRATIONS_PER_HOUR) throw new UserError("Too many new accounts were created recently. Try again in an hour.");
  const passwordHash = await hashPassword(input.password);
  try {
    return await inTx(async (tx) => {
      const u = await one<{ id: string }>("INSERT INTO users (email, password_hash, role) VALUES ($1,$2,'borrower') RETURNING id", [input.email, passwordHash], tx);
      await tx.query("INSERT INTO borrower_profiles (user_id, full_name, mobile) VALUES ($1,$2,$3)", [u!.id, input.fullName, input.mobile]);
      await audit(tx, u!.id, "account.registered", "user", u!.id);
      return u!.id;
    });
  } catch (e) {
    if (isUniqueViolation(e, "users_email_key")) throw new UserError("An account with this email already exists. Try signing in.");
    throw e;
  }
}

export async function createAdmin(email: string, password: string): Promise<string> {
  const passwordHash = await hashPassword(password);
  return inTx(async (tx) => {
    const u = await one<{ id: string }>("INSERT INTO users (email, password_hash, role) VALUES ($1,$2,'admin') RETURNING id", [email, passwordHash], tx);
    await audit(tx, null, "account.admin_created", "user", u!.id);
    return u!.id;
  });
}

/** Returns a session token, or throws a message that does not say which part was wrong. */
export async function signIn(email: string, password: string): Promise<{ token: string; role: Actor["role"] }> {
  // Count this attempt before checking the password, so many guesses sent at once cannot slip past the limit.
  const attempt = (await one<{ id: string }>("INSERT INTO login_failures (email) VALUES ($1) RETURNING id", [email]))!.id;
  const recent = await one<{ n: number }>("SELECT count(*)::int n FROM login_failures WHERE email=$1 AND at > now() - interval '15 minutes'", [email]);
  if (recent!.n > MAX_FAILURES) {
    await one("DELETE FROM login_failures WHERE id=$1", [attempt]);
    throw new UserError("Too many failed attempts. Try again in 15 minutes.");
  }
  const u = await one<{ id: string; role: Actor["role"]; status: string; password_hash: string }>("SELECT * FROM users WHERE email=$1", [email]);
  const ok = await verifyPassword(password, u?.password_hash ?? (await (dummyHash ??= hashPassword(newToken()))));
  if (!u || !ok) throw new UserError("The email or password is incorrect.");
  if (u.status !== "active") throw new UserError("This account is disabled. Contact the administrator.");
  const token = newToken();
  await inTx(async (tx) => {
    await tx.query("DELETE FROM login_failures WHERE email=$1 OR at < now() - interval '1 day'", [email]);
    await tx.query("DELETE FROM sessions WHERE expires_at < now()");
    await tx.query("INSERT INTO sessions VALUES ($1,$2, now() + make_interval(hours => $3))", [hashToken(token), u.id, SESSION_HOURS[u.role]]);
    await audit(tx, u.id, "account.signed_in", "user", u.id);
  });
  return { token, role: u.role };
}

export const signOut = (token: string) => one("DELETE FROM sessions WHERE token_hash=$1", [hashToken(token)]);

export const actorForToken = (token: string) =>
  one<Actor>("SELECT u.id, u.role, u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at > now() AND u.status='active'", [hashToken(token)]);

export async function saveProfile(actor: Actor, input: z.infer<typeof profileInput>) {
  await inTx(async (tx) => {
    const before = await one("SELECT full_name, mobile, address, gcash_last4 FROM borrower_profiles WHERE user_id=$1 FOR UPDATE", [actor.id], tx);
    const last4 = input.gcash.slice(-4);
    await tx.query("UPDATE borrower_profiles SET full_name=$2, mobile=$3, address=$4, gcash_number_enc=$5, gcash_last4=$6 WHERE user_id=$1",
      [actor.id, input.fullName, input.mobile, input.address, encrypt(input.gcash), last4]);
    await audit(tx, actor.id, "profile.updated", "user", actor.id, before,
      { full_name: input.fullName, mobile: input.mobile, address: input.address, gcash_last4: last4 });
  });
}

export async function setBorrowerStatus(actor: Actor, userId: string, status: "active" | "disabled") {
  requireAdmin(actor);
  await inTx(async (tx) => {
    const u = await one<{ status: string }>("SELECT status FROM users WHERE id=$1 AND role='borrower' FOR UPDATE", [userId], tx);
    if (!u) throw new UserError("Borrower not found.");
    await tx.query("UPDATE users SET status=$2 WHERE id=$1", [userId, status]);
    if (status === "disabled") await tx.query("DELETE FROM sessions WHERE user_id=$1", [userId]);
    await audit(tx, actor.id, "account.status_changed", "user", userId, { status: u.status }, { status });
  });
}

export const adminIds = async (tx?: Parameters<typeof many>[2]) =>
  (await many<{ id: string }>("SELECT id FROM users WHERE role='admin' AND status='active'", [], tx)).map((r) => r.id);

export function requireAdmin(actor: Actor) {
  if (actor.role !== "admin") throw new UserError("Only the administrator can do this.");
}
