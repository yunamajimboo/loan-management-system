import "./env";
import { pool } from "../src/lib/db";
import { email as emailSchema } from "../src/lib/validation";
import { createAdmin } from "../src/services/accounts";

// Usage: ADMIN_PASSWORD='...' npm run admin:create -- admin@example.com
const email = emailSchema.parse(process.argv[2]);
const password = process.env.ADMIN_PASSWORD ?? "";
if (password.length < 12) throw new Error("Set ADMIN_PASSWORD to at least 12 characters.");
await createAdmin(email, password);
console.log(`Created administrator ${email}.`);
await pool().end();
