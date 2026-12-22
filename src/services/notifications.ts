import nodemailer from "nodemailer";
import { inTx, many, one, type Tx } from "../lib/db";
import { adminIds } from "./accounts";

type Alert = {
  type: string; message: string; borrowerId?: string; loanId?: string; highPriority?: boolean;
  /** The same key is never sent twice to the same person, however often a job runs. */
  key: string;
};

export async function notify(tx: Tx, recipientId: string, a: Alert) {
  for (const channel of ["in_app", "email"] as const) {
    const status = channel === "in_app" ? "sent" : process.env.SMTP_URL ? "queued" : "not_configured";
    await tx.query(
      `INSERT INTO notifications (recipient_id, borrower_id, loan_id, type, message, high_priority, channel, delivery_status, dedupe_key, sent_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, CASE WHEN $8='sent' THEN now() END)
       ON CONFLICT (recipient_id, channel, dedupe_key) DO NOTHING`,
      [recipientId, a.borrowerId ?? null, a.loanId ?? null, a.type, a.message, a.highPriority ?? false, channel, status, a.key],
    );
  }
}

export async function notifyAdmins(tx: Tx, a: Alert) {
  for (const id of await adminIds(tx)) await notify(tx, id, a);
}

const MAX_ATTEMPTS = 5;

/** Send queued emails. Each row is locked while it is sent, so parallel workers do not send it twice. */
export async function sendQueuedEmails(send = smtpSend): Promise<number> {
  if (!process.env.SMTP_URL && send === smtpSend) return 0;
  let sent = 0;
  const tried: string[] = [];
  for (;;) {
    const more = await inTx(async (tx) => {
      const n = await one<{ id: string; email: string; type: string; message: string; high_priority: boolean }>(
        `SELECT n.id, n.type, n.message, n.high_priority, u.email FROM notifications n JOIN users u ON u.id=n.recipient_id
         WHERE n.channel='email' AND n.delivery_status='queued' AND NOT n.id = ANY($1::uuid[])
         ORDER BY n.created_at LIMIT 1 FOR UPDATE OF n SKIP LOCKED`, [tried], tx);
      if (!n) return false;
      tried.push(n.id);
      try {
        await send(n.email, (n.high_priority ? "[High priority] " : "") + n.type.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()), n.message);
        await tx.query("UPDATE notifications SET delivery_status='sent', sent_at=now(), attempts=attempts+1 WHERE id=$1", [n.id]);
        sent++;
      } catch (e) {
        console.error("email failed", n.id, (e as Error).message);
        await tx.query("UPDATE notifications SET attempts=attempts+1, delivery_status=CASE WHEN attempts+1 >= $2 THEN 'failed' ELSE 'queued' END WHERE id=$1", [n.id, MAX_ATTEMPTS]);
      }
      return true;
    });
    if (!more) return sent;
  }
}

async function smtpSend(to: string, subject: string, text: string) {
  await nodemailer.createTransport(process.env.SMTP_URL!).sendMail({ from: process.env.MAIL_FROM, to, subject, text });
}

export const inbox = (userId: string) =>
  many<{ id: string; type: string; message: string; high_priority: boolean; created_at: Date; read_at: Date | null; loan_id: string | null }>(
    "SELECT * FROM notifications WHERE recipient_id=$1 AND channel='in_app' ORDER BY created_at DESC, id LIMIT 100", [userId]);
export const unreadCount = async (userId: string) =>
  (await one<{ n: number }>("SELECT count(*)::int n FROM notifications WHERE recipient_id=$1 AND channel='in_app' AND read_at IS NULL", [userId]))!.n;
export const markAllRead = (userId: string) =>
  one("UPDATE notifications SET read_at=now() WHERE recipient_id=$1 AND channel='in_app' AND read_at IS NULL", [userId]);
