import { CanActivate, ExecutionContext, HttpException, HttpStatus, Inject, Injectable, SetMetadata } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request, Response } from "express";

/**
 * Fixed-window attempt counter, IN MEMORY.
 * Per-process only and wiped on every restart/deploy: an attacker who can restart the API gets a fresh budget,
 * and a second API instance would have its own counters. That is acceptable for the single-server deploy
 * (one API container behind Caddy). Move this to Postgres/Redis before running more than one instance.
 */
export class AttemptLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts this attempt. Returns 0 if allowed, else the seconds until the window ends. The attempt is counted BEFORE the work, so parallel requests cannot all slip under the limit. */
  hit(key: string): number {
    const t = this.now();
    if (this.hits.size > 1000) this.sweep(t);
    let e = this.hits.get(key);
    if (!e || e.resetAt <= t) {
      e = { count: 0, resetAt: t + this.windowMs };
      this.hits.set(key, e);
    }
    if (e.count >= this.max) return Math.max(1, Math.ceil((e.resetAt - t) / 1000)); // blocked attempts do not extend the window
    e.count++;
    return 0;
  }

  reset(key: string) {
    this.hits.delete(key);
  }

  private sweep(t: number) {
    for (const [k, e] of this.hits) if (e.resetAt <= t) this.hits.delete(k);
  }
}

const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_EMAIL_IP = 5; // login attempts per (email + IP) per window; success clears it
const MAX_PER_IP = 30; // login attempts per IP across all emails (stops one IP trying many emails); success does NOT clear it
const MAX_REGISTER_PER_IP = 10; // register attempts per IP (invite-code guessing)

export type RateScope = "login" | "register";
const SCOPE_KEY = "rateScope";
export const RateLimited = (scope: RateScope) => SetMetadata(SCOPE_KEY, scope);

type Limited = Request & { loginPairKey?: string };

/** The client IP. Needs `trust proxy` = 1 (see configureProxyTrust): then req.ip is the address Caddy saw, not anything the client wrote into X-Forwarded-For. */
export const clientIp = (req: Request) => req.ip ?? req.socket.remoteAddress ?? "unknown";

@Injectable()
export class RateLimitService {
  private readonly loginPair = new AttemptLimiter(MAX_PER_EMAIL_IP, WINDOW_MS);
  private readonly loginIp = new AttemptLimiter(MAX_PER_IP, WINDOW_MS);
  private readonly register = new AttemptLimiter(MAX_REGISTER_PER_IP, WINDOW_MS);

  /** Returns seconds to wait, or 0 when the request may go on. The answer never depends on whether the email exists. */
  check(scope: RateScope, req: Limited): number {
    const ip = clientIp(req);
    if (scope === "register") return this.register.hit(ip);
    const raw = (req.body as { email?: unknown } | undefined)?.email;
    const email = (typeof raw === "string" ? raw : "").trim().toLowerCase().slice(0, 254);
    const ipWait = this.loginIp.hit(ip);
    req.loginPairKey = `${ip}|${email}`;
    return Math.max(ipWait, this.loginPair.hit(req.loginPairKey));
  }

  loginSucceeded(req: Limited) {
    if (req.loginPairKey) this.loginPair.reset(req.loginPairKey);
  }
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    const scope = this.reflector.get<RateScope | undefined>(SCOPE_KEY, ctx.getHandler());
    if (!scope) return true;
    const http = ctx.switchToHttp();
    const wait = this.limits.check(scope, http.getRequest<Limited>());
    if (wait === 0) return true;
    http.getResponse<Response>().setHeader("Retry-After", String(wait));
    throw new HttpException(`Too many attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`, HttpStatus.TOO_MANY_REQUESTS);
  }
}
