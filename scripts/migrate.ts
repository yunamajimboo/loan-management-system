import "./env";
import { pool } from "../src/lib/db";
import { migrate } from "../src/lib/migrate";

const applied = await migrate();
console.log(applied.length ? `Applied: ${applied.join(", ")}` : "The database is up to date.");
await pool().end();
