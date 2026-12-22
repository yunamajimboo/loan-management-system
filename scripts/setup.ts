/**
 * Prepares a copy for trying out: settings file, database tables and accounts. Safe to run again.
 * `npm run setup` adds made-up borrowers. `npm run setup you@example.com` adds only your administrator account.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

if (!existsSync(".env")) {
  const key = randomBytes(32).toString("base64");
  writeFileSync(".env", readFileSync(".env.example", "utf8").replace("DATA_ENCRYPTION_KEY=", `DATA_ENCRYPTION_KEY=${key}`), { mode: 0o600 });
  console.log("Created .env with a new encryption key.");
}
process.loadEnvFile(".env");

const { one, pool } = await import("../src/lib/db");
const { migrate } = await import("../src/lib/migrate");
for (let attempt = 1; ; attempt++) {
  try {
    await one("SELECT 1");
    break;
  } catch (e) {
    if (attempt === 30) {
      console.error(`Could not reach the database: ${(e as Error).message || (e as { code?: string }).code}\nIs Docker running? Start the database with: docker compose up -d`);
      process.exit(1);
    }
    if (attempt === 1) console.log("Waiting for the database...");
    await new Promise((r) => setTimeout(r, 1000));
  }
}
await migrate();
const used = await one("SELECT 1 FROM users LIMIT 1");
await pool().end();

if (used) {
  console.log("The database is ready and already has accounts, so nothing was added.");
} else {
  const password = randomBytes(9).toString("base64url");
  const own = process.argv[2];
  if (own) execFileSync(process.execPath, ["--import", "tsx", "scripts/create-admin.ts", own], { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, ADMIN_PASSWORD: password } });
  else execFileSync(process.execPath, ["--import", "tsx", "scripts/seed-demo.ts"], { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, DEMO_PASSWORD: password } });
  console.log(`\nReady. Your sign-in details:\n\n  Administrator  ${own ?? "admin@example.com"}${own ? "" : "\n  Borrower       ana@example.com"}\n  Password       ${password}   (write it down, it is not shown again)\n\nNext, run: npm run build\nThen:      npm start\nand open http://localhost:3000`);
}
