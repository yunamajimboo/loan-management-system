import { randomBytes } from "node:crypto";
import { pool } from "../src/lib/db";
import { migrate } from "../src/lib/migrate";

/** Point the app at TEST_DATABASE_URL and give this file its own empty schema, so files can run side by side. */
export async function freshDatabase(schema: string) {
  const url = new URL(process.env.TEST_DATABASE_URL ?? "postgres://missing/");
  if (!url.pathname.includes("test")) throw new Error("Set TEST_DATABASE_URL to a throwaway database whose name contains 'test'.");
  url.searchParams.set("options", `-c search_path=${schema}`);
  process.env.DATABASE_URL = url.toString();
  process.env.DATA_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  delete process.env.SMTP_URL;
  await pool().query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema}`);
  await migrate();
}
