import { pictureResponse } from "@/lib/picture";
import { requireRole } from "@/lib/session";
import { repaymentQr } from "@/services/qr-pictures";

export async function GET() {
  return pictureResponse(await repaymentQr(await requireRole()), "gcash-qr.png");
}
