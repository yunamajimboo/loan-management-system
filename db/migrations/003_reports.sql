-- Every movement on the simulated funding account, so its history can be reported and adds up to its balance.
CREATE TABLE mock_provider_transactions (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('opening_balance','adjustment','payout')),
  amount numeric(14,2) NOT NULL,
  balance_after numeric(14,2) NOT NULL CHECK (balance_after >= 0),
  reference text
);
INSERT INTO mock_provider_transactions (kind, amount, balance_after)
  SELECT 'opening_balance', balance, balance FROM mock_provider_account;

-- When each background job last finished, so the app can warn if the worker has stopped.
CREATE TABLE job_runs (
  job text PRIMARY KEY,
  day date NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE login_failures ADD COLUMN id bigserial PRIMARY KEY;
