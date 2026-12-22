import "server-only";
import { cookies } from "next/headers";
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
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: SESSION_HOURS.borrower * 3600,
    secure: process.env.APP_URL?.startsWith("https://") ?? process.env.NODE_ENV === "production",
  });
}
export const clearSessionCookie = async () => (await cookies()).delete(COOKIE);
