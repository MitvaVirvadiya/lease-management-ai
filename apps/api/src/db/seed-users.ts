import { config } from "dotenv";
import { resolve } from "path";
config({ path: resolve(__dirname, "../../../../.env") });

import { z } from "zod";
import { hashPassword } from "../auth/password";
import { client, db } from "./client";
import { users } from "./schema";

// Usage: SEED_USERS_JSON='[{"email":"a@example.com","password":"at-least-10-chars"},{"email":"b@example.com","password":"..."}]' npm run db:seed-users -w @lease-os/api
// Creates normal (non-admin) accounts, so public sign-up can stay closed (empty INVITE_CODE in production). Re-running resets that account's password;
// it never changes an existing account's role, so it cannot demote an admin.
const Input = z.array(z.object({ email: z.string().email(), password: z.string().min(10) })).min(1).max(20);

async function main() {
  const raw = process.env.SEED_USERS_JSON;
  if (!raw) throw new Error('Set SEED_USERS_JSON, for example [{"email":"a@example.com","password":"at-least-10-chars"}]');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("SEED_USERS_JSON is not valid JSON");
  }
  const list = Input.safeParse(parsed);
  if (!list.success) throw new Error("SEED_USERS_JSON must be a list of {email, password}, passwords at least 10 characters");
  for (const u of list.data) {
    const email = u.email.trim().toLowerCase();
    const passwordHash = await hashPassword(u.password);
    await db.insert(users).values({ email, passwordHash, role: "user" }).onConflictDoUpdate({ target: users.email, set: { passwordHash } });
    console.log(`user ready: ${email}`);
  }
}

main().then(
  () => client.end(),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    return client.end().then(() => process.exit(1));
  },
);
