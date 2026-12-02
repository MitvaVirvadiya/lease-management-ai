import { CanActivate, createParamDecorator, ExecutionContext, ForbiddenException, Inject, Injectable, SetMetadata, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { eq } from "drizzle-orm";
import { db } from "../db/client";
import { users } from "../db/schema";
import { Role, Session, verifyToken } from "./token";

const PUBLIC_KEY = "isPublic";
const ROLES_KEY = "roles";

/** Routes are private by default (global AuthGuard). Mark the few open ones (health, login, register) with this. */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
/** Only these roles may call the route. Put on a class or a single handler. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

type AuthedRequest = { headers: { authorization?: string }; user?: Session };

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
    const session = token ? verifyToken(token) : null;
    if (!session) throw new UnauthorizedException();
    // One indexed primary-key lookup per request: a token issued before the last password change (or for a deleted user) stops working.
    // Seconds compare: a token minted in the same second as the change is still accepted (known, tiny window).
    const [row] = await db.select({ changedAt: users.passwordChangedAt }).from(users).where(eq(users.id, session.sub)).limit(1);
    if (!row || (row.changedAt && session.iat !== undefined && Math.floor(row.changedAt.getTime() / 1000) > session.iat)) throw new UnauthorizedException();
    req.user = session;
    return true;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets);
    if (!roles || roles.length === 0) return true;
    const user = ctx.switchToHttp().getRequest<AuthedRequest>().user;
    if (!user || !roles.includes(user.role)) throw new ForbiddenException();
    return true;
  }
}

/** The logged-in user, taken from the verified token. Never read the user id from the request body. */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): Session => ctx.switchToHttp().getRequest<AuthedRequest>().user!);
