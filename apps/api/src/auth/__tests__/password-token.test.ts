import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../password";
import { jwtSecret, signToken, verifyToken } from "../token";

const SECRET = process.env.JWT_SECRET!;
const session = { sub: "3f0c1c52-0000-4000-8000-000000000001", email: "a@test.invalid", role: "user" as const };

describe("password hashing", () => {
  it("accepts the right password and rejects a wrong one", async () => {
    const stored = await hashPassword("correct horse battery");
    expect(await verifyPassword("correct horse battery", stored)).toBe(true);
    expect(await verifyPassword("correct horse batterY", stored)).toBe(false);
  });

  it("never stores the password and salts every hash differently", async () => {
    const [a, b] = await Promise.all([hashPassword("same-password-1"), hashPassword("same-password-1")]);
    expect(a).not.toBe(b);
    expect(a).not.toContain("same-password-1");
  });

  it("returns false (does not throw) for a malformed stored value", async () => {
    for (const bad of ["", "plain-text", "s1$$", "s2$aa$bb"]) expect(await verifyPassword("x", bad)).toBe(false);
  });
});

describe("tokens", () => {
  it("round-trips a session", () => {
    expect(verifyToken(signToken(session))).toMatchObject(session);
  });

  it("rejects a token signed with another secret", () => {
    const forged = jwt.sign({ role: "admin", email: session.email }, "x".repeat(40), { subject: session.sub });
    expect(verifyToken(forged)).toBeNull();
  });

  it("rejects a tampered payload (user token edited to say admin)", () => {
    const [h, , sig] = signToken(session).split(".");
    const payload = Buffer.from(JSON.stringify({ sub: session.sub, email: session.email, role: "admin" })).toString("base64url");
    expect(verifyToken(`${h}.${payload}.${sig}`)).toBeNull();
  });

  it("rejects an unsigned token (alg: none)", () => {
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    expect(verifyToken(`${enc({ alg: "none", typ: "JWT" })}.${enc({ sub: session.sub, email: session.email, role: "admin" })}.`)).toBeNull();
  });

  it("rejects an expired token", () => {
    const old = jwt.sign({ role: "user", email: session.email }, SECRET, { subject: session.sub, expiresIn: -10 });
    expect(verifyToken(old)).toBeNull();
  });

  it("rejects a valid signature with an unknown role or missing subject", () => {
    expect(verifyToken(jwt.sign({ role: "root", email: session.email }, SECRET, { subject: session.sub }))).toBeNull();
    expect(verifyToken(jwt.sign({ role: "user", email: session.email }, SECRET))).toBeNull();
  });

  it("rejects garbage", () => {
    for (const t of ["", "abc", "a.b.c"]) expect(verifyToken(t)).toBeNull();
  });

  it("refuses to run without a real secret", () => {
    expect(() => jwtSecret({ JWT_SECRET: "short" } as NodeJS.ProcessEnv)).toThrow("JWT_SECRET");
    expect(() => jwtSecret({} as NodeJS.ProcessEnv)).toThrow("JWT_SECRET");
  });
});
