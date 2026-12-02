import { Body, Controller, Get, HttpCode, Inject, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { AuthService } from "./auth.service";
import { CurrentUser, Public } from "./guards";
import { RateLimitGuard, RateLimited, RateLimitService } from "./rate-limit";
import type { Session } from "./token";

@UseGuards(RateLimitGuard)
@Controller("auth")
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  @Public()
  @RateLimited("register")
  @Post("register")
  register(@Body() body: unknown) {
    return this.auth.register(body);
  }

  @Public()
  @RateLimited("login")
  @Post("login")
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request) {
    const out = await this.auth.login(body); // a failure throws and the attempt stays counted (the guard counts before the work)
    this.limits.loginSucceeded(req);
    return out;
  }

  @Get("me")
  me(@CurrentUser() user: Session) {
    return { id: user.sub, email: user.email, role: user.role };
  }
}
