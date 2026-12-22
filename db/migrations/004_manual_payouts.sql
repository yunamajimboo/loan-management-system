-- Payouts the administrator sends by hand in GCash. They count only once the borrower confirms receipt.
ALTER TABLE payouts ADD COLUMN sent_on date;
ALTER TABLE payouts ADD CONSTRAINT payouts_manual_complete
  CHECK (provider <> 'manual' OR (NOT simulated AND sent_on IS NOT NULL AND provider_reference IS NOT NULL));

-- A reference may be entered again only after its first record was withdrawn or failed.
ALTER TABLE payouts DROP CONSTRAINT payouts_provider_provider_reference_key;
CREATE UNIQUE INDEX payouts_reference_once ON payouts (provider, provider_reference) WHERE status <> 'failed';

ALTER TABLE payout_events DROP CONSTRAINT payout_events_source_check;
ALTER TABLE payout_events ADD CONSTRAINT payout_events_source_check
  CHECK (source IN ('request','webhook','status_check','administrator','borrower'));

-- Where borrowers send their repayments.
CREATE TABLE repayment_account (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  account_name text NOT NULL,
  gcash_number_enc text NOT NULL
);
