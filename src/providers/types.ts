export type ProviderPayout = {
  /** Our payout ID, which the provider uses to recognise a repeated request. */
  id: string;
  reference: string;
  amount: string;
  status: "pending" | "succeeded" | "failed";
  failureReason?: string;
  completedAt?: Date;
};

export type ProviderTransaction = { at: Date; kind: string; /** Negative when money leaves the account. */ amount: string; balanceAfter: string; reference: string | null };

/**
 * What the loan system needs from a payment provider. A real provider is added by implementing this,
 * without touching loan logic.
 */
export interface PayoutProvider {
  readonly name: string;
  /** True when no real money moves. Stored on every payout. */
  readonly simulated: boolean;
  /** Money available to send, as reported by the provider. */
  balance(): Promise<string>;
  /** Must be idempotent: sending the same id again returns the first payout and moves no more money. */
  send(p: { id: string; amount: string; mobile: string; recipientName: string }): Promise<ProviderPayout>;
  /** The provider's record, or null if it never received this id. */
  find(id: string): Promise<ProviderPayout | null>;
  list(): Promise<ProviderPayout[]>;
  /** Movements on the funding account between two Philippine dates, oldest first. */
  transactions(from: string, to: string): Promise<ProviderTransaction[]>;
  /** Returns the payout id a genuine message is about, or null if the message is not genuine. */
  readWebhook(body: string, headers: Headers): string | null;
}
