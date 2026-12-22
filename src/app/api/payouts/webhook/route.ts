import { handleWebhook } from "@/services/payouts";

const MAX_BYTES = 64 * 1024;

export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") ?? MAX_BYTES + 1) > MAX_BYTES) return new Response(null, { status: 413 });
  const result = await handleWebhook(await request.text(), request.headers);
  return new Response(null, { status: result === "ok" ? 204 : 401 });
}
