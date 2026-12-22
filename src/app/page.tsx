import { redirect } from "next/navigation";
import { currentActor, homeFor } from "@/lib/session";

export default async function Home() {
  const actor = await currentActor();
  redirect(actor ? homeFor(actor.role) : "/login");
}
