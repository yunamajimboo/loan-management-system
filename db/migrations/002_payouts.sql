-- The number a borrower confirmed for this loan. A payout cannot be sent without it.
ALTER TABLE loans
  ADD COLUMN gcash_number_enc text,
  ADD COLUMN gcash_last4 text,
  ADD COLUMN gcash_confirmed_at timestamptz;

ALTER TABLE payouts ADD COLUMN gcash_last4 text;
CREATE INDEX payouts_loan_idx ON payouts (loan_id);

-- Everything the provider told us about a payout, in order.
CREATE TABLE payout_events (
  id bigserial PRIMARY KEY,
  payout_id uuid NOT NULL REFERENCES payouts(id),
  at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('request','webhook','status_check')),
  result text NOT NULL,
  detail text
);
CREATE INDEX payout_events_payout_idx ON payout_events (payout_id);

CREATE TABLE reconciliations (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  provider text NOT NULL,
  checked int NOT NULL,
  mismatches jsonb NOT NULL
);

-- The simulated provider's own books. Only src/providers/mock.ts may use these tables.
CREATE TABLE mock_provider_account (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  balance numeric(14,2) NOT NULL CHECK (balance >= 0),
  next_result text NOT NULL DEFAULT 'success' CHECK (next_result IN ('success','pending','failed','no_reply'))
);
INSERT INTO mock_provider_account (balance) VALUES (1000);
CREATE TABLE mock_provider_payouts (
  id uuid PRIMARY KEY,
  reference text NOT NULL UNIQUE,
  amount numeric(14,2) NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','succeeded','failed')),
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
