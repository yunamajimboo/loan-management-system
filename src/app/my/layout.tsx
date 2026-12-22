import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { requireRole } from "@/lib/session";

export default async function Layout({ children }: { children: ReactNode }) {
  return <Shell actor={await requireRole("borrower")}>{children}</Shell>;
}
