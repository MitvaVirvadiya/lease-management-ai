import jwt from "jsonwebtoken";

export type Role = "user" | "admin";
export type Session = { sub: string; role: Role; email: string; iat?: number }; // iat (seconds) is set on verified tokens

const MIN_SECRET_LENGTH = 32;
const EXPIRES_IN = "8h";

/** Fail loudly on a missing secret. A silent fallback would make every token forgeable. */
export function jwtSecret(env = process.env): string {
  const s = env.JWT_SECRET;
  if (!s || s.length < MIN_SECRET_LENGTH) throw new Error(`JWT_SECRET must be set (at least ${MIN_SECRET_LENGTH} characters)`);
  return s;
}

export const signToken = (s: Session): string => jwt.sign({ role: s.role, email: s.email }, jwtSecret(), { subject: s.sub, expiresIn: EXPIRES_IN, algorithm: "HS256" });

/** Returns the session, or null for anything wrong (bad signature, expired, wrong algorithm, missing fields). */
export function verifyToken(token: string): Session | null {
  const secret = jwtSecret(); // outside the try: a misconfigured server must crash, not answer 401 to everyone
  try {
    const p = jwt.verify(token, secret, { algorithms: ["HS256"] }) as jwt.JwtPayload; // pinning the algorithm blocks the "alg: none" trick
    if (typeof p.sub !== "string" || typeof p.email !== "string" || (p.role !== "user" && p.role !== "admin")) return null;
    return { sub: p.sub, role: p.role, email: p.email, iat: typeof p.iat === "number" ? p.iat : undefined };
  } catch {
    return null;
  }
}
