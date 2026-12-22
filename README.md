# Loan Management System

A web app where borrowers apply for loans and track repayments, and an administrator reviews, configures and monitors them.

**Status:** loans work from application to final repayment. Payouts use a simulated GCash provider and are labelled SIMULATED everywhere. No real money can move.

## Run it on your computer

You need Node.js 22 or newer and Docker.

```sh
npm install
cp .env.example .env        # then set DATA_ENCRYPTION_KEY: openssl rand -base64 32
docker compose up -d
npm run db:migrate
ADMIN_PASSWORD='choose-a-long-password' npm run admin:create -- you@example.com
npm run dev                 # http://localhost:3000
npm run worker              # in a second terminal: loan checks, payout checks and email
```

To look around with fictional borrowers and simulated payouts, run `DEMO_PASSWORD='choose-a-long-password' npm run db:seed-demo` on an empty database, instead of `admin:create`. Sign in as `admin@example.com` or `ana@example.com`.

## How it is organised

| Path | What it holds |
| --- | --- |
| `src/lib/ledger.ts` | Interest, schedules, penalties and loan status. Pure code with no database access. |
| `src/services/` | Everything that changes data. Each function checks permission and writes the audit trail. |
| `src/providers/` | Payment providers. `types.ts` is what a real provider must implement; `mock.ts` is the simulated one. |
| `src/app/` | Screens. `/my` is for borrowers, `/admin` for the administrator. |
| `scripts/worker.ts` | Daily loan check and payout reconciliation (Philippine time), unfinished payout checks and email. |
| `db/migrations/` | Database schema. Add a new numbered file for each change. |

Balances are never edited directly. A loan is replayed from its fixed terms, payout date and verified payments, so a payment verified late but dated on time removes any penalty it should not have caused.

After the last due date no more regular interest is added; an unpaid installment only gathers late penalties.

## Payout safety

- A loan starts only when the provider confirms the payout, never because a request was sent.
- The payout is saved before the provider is called, and the database allows one unfinished or successful payout per loan.
- Retries reuse the same payout ID. A lost reply counts as pending, not failed.
- Provider messages (`/api/payouts/webhook`) are only a nudge: their signature is checked, then the status is fetched from the provider.
- If the provider contradicts a recorded result, nothing changes automatically and the administrator is alerted.

To try failures and delays, sign in as the administrator and open Payouts, then Simulator controls.

## Tests

```sh
docker compose exec db createdb -U loan loan_test
TEST_DATABASE_URL=postgres://loan:loan@localhost:5432/loan_test npm test
```

The test database is wiped on every run.

## Before using it for real

- There is no email address confirmation or password reset yet.
- Email needs `SMTP_URL`. SMS needs a gateway, which is not connected.
- Use HTTPS, set `APP_URL` to the `https://` address, and back up both the database and `DATA_ENCRYPTION_KEY`.
- Check licensing and the current interest and penalty caps with the SEC or a lawyer.
