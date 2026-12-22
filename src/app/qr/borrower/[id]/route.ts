import { z } from "zod";
import { pictureResponse } from "@/lib/picture";
import { requireRole } from "@/lib/session";
import { borrowerQr } from "@/services/qr-pictures";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await requireRole();
  const { id } = await params;
  return pictureResponse(z.uuid().safeParse(id).success ? await borrowerQr(actor, id) : null, "borrower-gcash-qr.png");
}
