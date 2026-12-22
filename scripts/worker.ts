import "./env";
import { today } from "../src/lib/dates";
import { pool } from "../src/lib/db";
import { runDailyCheck } from "../src/services/loans";
import { sendQueuedEmails } from "../src/services/notifications";

// Checks loans once per Philippine calendar day (and at start-up), and sends queued email every minute.
const once = process.argv.includes("--once");
let lastDay = "";

async function tick() {
  const day = today();
  if (day !== lastDay) {
    const r = await runDailyCheck(day);
    console.log(`${day}: checked ${r.checked} loans, ${r.failed} failed`);
    if (!r.failed) lastDay = day;
    else if (once) process.exitCode = 1;
  }
  await sendQueuedEmails();
}

if (once) {
  await tick();
  await pool().end();
} else {
  for (;;) {
    await tick().catch((e) => console.error("worker error", e));
    await new Promise((r) => setTimeout(r, 60_000));
  }
}
