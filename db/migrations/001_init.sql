CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (email = lower(email)),
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','borrower')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (email)
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE login_failures (
  email text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_failures_idx ON login_failures (email, at);

CREATE TABLE borrower_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id),
  full_name text NOT NULL,
  mobile text NOT NULL,
  address text NOT NULL DEFAULT '',
  gcash_number_enc text,
  gcash_last4 text
);

CREATE TABLE loan_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  min_amount numeric(14,2) NOT NULL CHECK (min_amount > 0),
  max_amount numeric(14,2) NOT NULL,
  monthly_rate numeric(9,6) NOT NULL CHECK (monthly_rate >= 0 AND monthly_rate <= 1),
  term_options int[] NOT NULL CHECK (cardinality(term_options) > 0),
  interval_days int NOT NULL DEFAULT 15 CHECK (interval_days BETWEEN 1 AND 365),
  penalty_rate numeric(9,6) NOT NULL CHECK (penalty_rate >= 0 AND penalty_rate <= 1),
  penalty_base text NOT NULL CHECK (penalty_base IN ('overdue_amount','remaining_principal')),
  penalty_interval_days int NOT NULL DEFAULT 30 CHECK (penalty_interval_days BETWEEN 1 AND 365),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (max_amount >= min_amount)
);

INSERT INTO loan_products (name, min_amount, max_amount, monthly_rate, term_options, penalty_rate, penalty_base)
VALUES ('Standard loan (testing)', 10, 50, 0.05, '{2,4,6}', 0.05, 'overdue_amount');

CREATE SEQUENCE application_ref_seq;
CREATE SEQUENCE loan_ref_seq;
CREATE SEQUENCE repayment_ref_seq;

CREATE TABLE applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT 'LA-' || lpad(nextval('application_ref_seq')::text, 6, '0'),
  borrower_id uuid NOT NULL REFERENCES users(id),
  product_id uuid NOT NULL REFERENCES loan_products(id),
  full_name text NOT NULL,
  mobile text NOT NULL,
  email text NOT NULL,
  address text NOT NULL,
  gcash_number_enc text NOT NULL,
  gcash_last4 text NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  purpose text NOT NULL,
  installments int NOT NULL CHECK (installments BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','under_review','approved','rejected','cancelled','disbursed')),
  decision_reason text,
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX applications_borrower_idx ON applications (borrower_id);
CREATE INDEX applications_status_idx ON applications (status);

-- A loan carries its own copy of the terms, so later product edits never touch it.
CREATE TABLE loans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT 'LN-' || lpad(nextval('loan_ref_seq')::text, 6, '0'),
  application_id uuid NOT NULL UNIQUE REFERENCES applications(id),
  borrower_id uuid NOT NULL REFERENCES users(id),
  principal numeric(14,2) NOT NULL CHECK (principal > 0),
  monthly_rate numeric(9,6) NOT NULL,
  installments int NOT NULL,
  interval_days int NOT NULL,
  penalty_rate numeric(9,6) NOT NULL,
  penalty_base text NOT NULL CHECK (penalty_base IN ('overdue_amount','remaining_principal')),
  penalty_interval_days int NOT NULL,
  status text NOT NULL DEFAULT 'awaiting_payout'
    CHECK (status IN ('awaiting_payout','active','fully_paid','cancelled')),
  monitor_status text
    CHECK (monitor_status IN ('active','upcoming_due','at_risk','overdue','critical','fully_paid')),
  days_overdue int NOT NULL DEFAULT 0,
  disbursed_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status IN ('active','fully_paid')) = (disbursed_on IS NOT NULL))
);
CREATE INDEX loans_borrower_idx ON loans (borrower_id);

CREATE TABLE installments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_id uuid NOT NULL REFERENCES loans(id),
  seq int NOT NULL,
  due_date date NOT NULL,
  principal_due numeric(14,2) NOT NULL,
  interest_due numeric(14,2) NOT NULL,
  principal_paid numeric(14,2) NOT NULL DEFAULT 0,
  interest_paid numeric(14,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','partially_paid','fully_paid','overdue')),
  UNIQUE (loan_id, seq),
  CHECK (principal_paid BETWEEN 0 AND principal_due),
  CHECK (interest_paid BETWEEN 0 AND interest_due)
);

CREATE TABLE penalties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  installment_id uuid NOT NULL REFERENCES installments(id),
  charge_no int NOT NULL,
  charged_on date NOT NULL,
  base_amount numeric(14,2) NOT NULL,
  rate numeric(9,6) NOT NULL,
  amount numeric(14,2) NOT NULL,
  paid numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid >= 0),
  UNIQUE (installment_id, charge_no),
  CHECK (paid <= amount)
);

CREATE TABLE payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_id uuid NOT NULL REFERENCES loans(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'created' CHECK (status IN ('created','pending','succeeded','failed')),
  provider text NOT NULL,
  simulated boolean NOT NULL,
  provider_reference text,
  failure_reason text,
  authorized_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (provider, provider_reference)
);
-- At most one payout per loan may be in progress or successful.
CREATE UNIQUE INDEX payouts_one_live ON payouts (loan_id) WHERE status <> 'failed';

CREATE TABLE repayments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT 'RP-' || lpad(nextval('repayment_ref_seq')::text, 6, '0'),
  loan_id uuid NOT NULL REFERENCES loans(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('gcash','bank_transfer','cash')),
  reference text NOT NULL CHECK (reference <> ''),
  paid_on date NOT NULL,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','verified','rejected')),
  submitted_by uuid NOT NULL REFERENCES users(id),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  reject_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX repayments_loan_idx ON repayments (loan_id);
CREATE UNIQUE INDEX repayments_reference_once ON repayments (method, reference) WHERE status <> 'rejected';

CREATE TABLE repayment_allocations (
  id bigserial PRIMARY KEY,
  repayment_id uuid NOT NULL REFERENCES repayments(id),
  installment_id uuid NOT NULL REFERENCES installments(id),
  kind text NOT NULL CHECK (kind IN ('penalty','interest','principal')),
  charge_no int,
  amount numeric(14,2) NOT NULL CHECK (amount > 0)
);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES users(id),
  borrower_id uuid REFERENCES users(id),
  loan_id uuid REFERENCES loans(id),
  type text NOT NULL,
  message text NOT NULL,
  high_priority boolean NOT NULL DEFAULT false,
  channel text NOT NULL CHECK (channel IN ('in_app','email','sms')),
  delivery_status text NOT NULL CHECK (delivery_status IN ('queued','sent','failed','not_configured')),
  attempts int NOT NULL DEFAULT 0,
  dedupe_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  read_at timestamptz,
  UNIQUE (recipient_id, channel, dedupe_key)
);
CREATE INDEX notifications_queue_idx ON notifications (created_at) WHERE delivery_status = 'queued';

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid REFERENCES users(id),
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text NOT NULL,
  before jsonb,
  after jsonb
);
CREATE INDEX audit_entity_idx ON audit_log (entity, entity_id);

CREATE FUNCTION audit_log_is_append_only() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION 'audit_log is append-only'; END $$;
CREATE TRIGGER audit_log_no_change BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_is_append_only();
