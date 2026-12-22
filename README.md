# Loan Management System

A web app where borrowers apply for loans and track repayments, and an administrator reviews, configures and monitors them.

**Status:** loans work from application to final repayment. You can send a loan by hand from your own GCash and record it, or practise with a simulated provider, which is labelled SIMULATED everywhere. The app itself cannot move real money.

## Try it on your computer

Install [Node.js 22 or newer](https://nodejs.org), [Git](https://git-scm.com) and [Docker Desktop](https://www.docker.com/products/docker-desktop/), and start Docker Desktop. Then run these one at a time, with your own email in the `setup` line:

```sh
git clone https://github.com/yunamajimboo/loan-management-system.git
cd loan-management-system
npm install
docker compose up -d
npm run setup you@example.com
npm run build
npm start
```

`setup` prints your administrator password. Open http://localhost:3000 and sign in with it. To look around with made-up borrowers instead, leave the email out of the `setup` line.

Reminders and daily checks need a second terminal: `npm run worker`.

To start over, run `docker compose down -v`. **This deletes everything in the database.** Then repeat from `docker compose up -d`.

### Get the latest version

Stop the app with Ctrl+C, then run these. Your data is kept.

```sh
git pull
npm install
npm run db:migrate
npm run build
npm start
```

### Let someone else open it

Your computer must stay on with `npm start` running.

- **On the same Wi-Fi:** they open `http://YOUR-COMPUTER-ADDRESS:3000`. `npm start` shows the address next to "Network".
- **Anywhere else:** install [cloudflared](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) and run `cloudflared tunnel --url http://localhost:3000`. It prints a temporary web address. Anyone with that address can reach the sign-in page, so share it only with that person and press Ctrl+C when you finish.

### Lend real money by hand

1. The borrower registers and applies. You approve, and they confirm their GCash number.
2. On the loan page, under "Send it yourself with GCash", send the money in your own GCash app and enter the reference number.
3. The borrower opens the loan and confirms the money arrived. Only then does the loan start.
4. Under Repayments, save the GCash number borrowers should pay. They pay you in GCash and enter the reference number, and you verify it after checking your GCash.

To make this quicker, each person can add the QR picture from their own GCash app (tap QR, Generate QR, Receive Money via QR Code). The borrower adds it under My information, and you add yours under Repayments. The app then shows the right QR next to the exact amount. Pictures are encrypted in the database.

The app never connects to your GCash account and never asks for your MPIN or one-time codes.

## How it is organised

| Path | What it holds |
| --- | --- |
| `src/lib/ledger.ts` | Interest, schedules, penalties and loan status. Pure code with no database access. |
| `src/services/` | Everything that changes data. Each function checks permission and writes the audit trail. |
| `src/providers/` | Payment providers. `types.ts` is what a real provider must implement; `mock.ts` is the simulated one. |
| `src/reports/` | Report definitions and the Excel and PDF output. |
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

- There is no email address confirmation, password reset or two-step sign-in yet. Add two-step sign-in for administrators before real payouts.
- Put the app behind a proxy or host that limits requests per visitor. The app limits sign-in attempts per account and new accounts per hour, but not requests in general.
- Give the app a database account that does not own the tables, so it cannot switch off the audit trail's protection.
- Email needs `SMTP_URL`. SMS needs a gateway, which is not connected.
- Use HTTPS, set `APP_URL` to the `https://` address, and back up both the database and `DATA_ENCRYPTION_KEY`.
- Check licensing and the current interest and penalty caps with the SEC or a lawyer.
