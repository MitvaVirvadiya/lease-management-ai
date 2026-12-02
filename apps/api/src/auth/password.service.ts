import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { createHash, randomBytes } from "crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client";
import { passwordResets, users } from "../db/schema";
import { hashPassword, verifyPassword } from "./password";

export const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
const NewPassword = z.string().min(10).max(200); // same minimum as seeding and registration
const ChangeSchema = z.object({ currentPassword: z.string().min(1).max(200), newPassword: NewPassword });
const ResetSchema = z.object({ token: z.string().min(1).max(200), newPassword: NewPassword });

/** Only this hash is stored. The token is 256 random bits, so a fast hash is enough (nothing to brute-force), and lookup by hash is the comparison. */
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
  return r.data;
}

@Injectable()
export class PasswordService {
  /** Logged-in user changes their own password. Existing tokens (including the caller's) stop working: sign in again. */
  async change(userId: string, body: unknown): Promise<{ ok: true }> {
    const { currentPassword, newPassword } = parse(ChangeSchema, body);
    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) throw new ForbiddenException("Current password is incorrect");
    if (currentPassword === newPassword) throw new BadRequestException("The new password must differ from the current one");
    await db.update(users).set({ passwordHash: await hashPassword(newPassword), passwordChangedAt: sql`now()` }).where(eq(users.id, userId));
    await db.delete(passwordResets).where(eq(passwordResets.userId, userId)); // a pending reset link must not outlive a password the user just chose
    return { ok: true };
  }

  /** Admin issues a single-use token. The plaintext is returned once and never stored or logged. A newer token replaces any older unused one. */
  async issue(userId: string, adminId: string): Promise<{ token: string; expiresAt: Date }> {
    const [target] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
    if (!target) throw new NotFoundException("User not found");
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
    await db.transaction(async (tx) => {
      await tx.delete(passwordResets).where(and(eq(passwordResets.userId, userId), isNull(passwordResets.usedAt)));
      await tx.insert(passwordResets).values({ tokenHash: hashToken(token), userId, issuedBy: adminId, expiresAt });
    });
    return { token, expiresAt };
  }

  /** Consume a token. The single UPDATE ... WHERE used_at IS NULL AND expires_at > now() is the whole check: of N concurrent requests exactly one gets a row back. */
  async reset(body: unknown): Promise<{ ok: true }> {
    const { token, newPassword } = parse(ResetSchema, body);
    const passwordHash = await hashPassword(newPassword); // hashed first so a bad token costs the same time as a good one
    const ok = await db.transaction(async (tx) => {
      const [used] = await tx
        .update(passwordResets)
        .set({ usedAt: sql`now()` })
        .where(and(eq(passwordResets.tokenHash, hashToken(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, sql`now()`)))
        .returning({ userId: passwordResets.userId });
      if (!used) return false;
      await tx.update(users).set({ passwordHash, passwordChangedAt: sql`now()` }).where(eq(users.id, used.userId));
      return true; // token is marked used only if the password write committed with it
    });
    if (!ok) throw new BadRequestException("This reset link is invalid or has expired");
    return { ok: true };
  }
}
