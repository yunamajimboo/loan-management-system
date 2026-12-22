import { mockProvider } from "./mock";
import type { PayoutProvider } from "./types";

/** The provider named by PAYOUT_PROVIDER. Only the simulated one exists, so no real money can move. */
export function payoutProvider(): PayoutProvider {
  const name = process.env.PAYOUT_PROVIDER || "mock";
  if (name === "mock") return mockProvider;
  throw new Error(`Unknown PAYOUT_PROVIDER "${name}"`);
}
