import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { actorForToken, SESSION_HOURS, type Actor } from "../services/accounts";

const COOKIE = "session";

export const currentToken = async () => (await cookies()).get(COOKIE)?.value;

export const currentActor = cache(async (): Promise<Actor | undefined> => {
  const token = await currentToken();
  return token ? actorForToken(token) : undefined;
});

/** Every page and action calls this itself, so none depends on a layout for its protection. */
export async function requireRole(role?: Actor["role"]): Promise<Actor> {
  const actor = await currentActor();
  if (!actor) redirect("/login");
  if (role && actor.role !== role) redirect(homeFor(actor.role));
  return actor;
}

export const homeFor = (role: Actor["role"]) => (role === "admin" ? "/admin" : "/my");

export async function setSessionCookie(token: string) {
  // Behind a tunnel or proxy the visitor may be on https although APP_URL is a local address.
  const https = (await headers()).get("x-forwarded-proto")?.startsWith("https") || process.env.APP_URL?.startsWith("https://");
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: SESSION_HOURS.borrower * 3600,
    secure: Boolean(https),
  });
}
export const clearSessionCookie = async () => (await cookies()).delete(COOKIE);
