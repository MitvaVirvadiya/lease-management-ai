import { config } from "dotenv";
import { resolve } from "path";
config({ path: resolve(__dirname, "../../../../.env") });

import { hashPassword } from "../auth/password";
import { client, db } from "./client";
import { users } from "./schema";

// Usage: ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=... npm run db:seed-admin -w @lease-os/api
// Creates the admin, or resets that account's password and role. Admins cannot be created through the public register route.
async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password || password.length < 10) throw new Error("Set ADMIN_EMAIL and ADMIN_PASSWORD (at least 10 characters)");
  const passwordHash = await hashPassword(password);
  await db
    .insert(users)
    .values({ email, passwordHash, role: "admin" })
    .onConflictDoUpdate({ target: users.email, set: { passwordHash, role: "admin" } });
  console.log(`admin ready: ${email}`);
}

main().then(
  () => client.end(),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    return client.end().then(() => process.exit(1));
  },
);
