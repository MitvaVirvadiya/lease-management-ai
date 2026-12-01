import { BadRequestException, ConflictException, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { createHash, timingSafeEqual } from "crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client";
import { users } from "../db/schema";
import { hashPassword, verifyAgainstDummy, verifyPassword } from "./password";
import { signToken, type Session } from "./token";

const Email = z.string().trim().toLowerCase().pipe(z.email().max(254));
// role is NOT in these schemas: zod drops unknown keys, so a client cannot register itself as admin
const RegisterSchema = z.object({ email: Email, password: z.string().min(10).max(200), inviteCode: z.string().max(200).optional() });
const LoginSchema = z.object({ email: Email, password: z.string().min(1).max(200) });

export type AuthResult = { token: string; user: { id: string; email: string; role: Session["role"] } };

const sha = (s: string) => createHash("sha256").update(s).digest();
const sameSecret = (a: string, b: string) => timingSafeEqual(sha(a), sha(b));
const isUniqueViolation = (err: unknown) => [err, (err as { cause?: unknown } | null)?.cause].some((e) => (e as { code?: string } | null)?.code === "23505");

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
  return r.data;
}

const result = (u: { id: string; email: string; role: Session["role"] }): AuthResult => ({ token: signToken({ sub: u.id, email: u.email, role: u.role }), user: { id: u.id, email: u.email, role: u.role } });

@Injectable()
export class AuthService {
  async register(body: unknown): Promise<AuthResult> {
    const { email, password, inviteCode } = parse(RegisterSchema, body);

    // Sign-up is gated by an invite code so a public URL cannot be used to burn LLM credits. In production, no code configured = sign-up closed.
    const invite = process.env.INVITE_CODE;
    if (!invite && process.env.NODE_ENV === "production") throw new ForbiddenException("Registration is closed");
    if (invite && !(inviteCode && sameSecret(inviteCode, invite))) throw new ForbiddenException("Invalid invite code");

    try {
      const [row] = await db
        .insert(users)
        .values({ email, passwordHash: await hashPassword(password), role: "user" })
        .returning();
      return result(row!);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException("An account with this email already exists");
      throw err;
    }
  }

  async login(body: unknown): Promise<AuthResult> {
    const { email, password } = parse(LoginSchema, body);
    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user) {
      await verifyAgainstDummy(password);
      throw new UnauthorizedException("Invalid email or password"); // same message and same cost as a wrong password
    }
    if (!(await verifyPassword(password, user.passwordHash))) throw new UnauthorizedException("Invalid email or password");
    return result(user);
  }
}
