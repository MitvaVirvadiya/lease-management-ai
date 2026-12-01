import { Body, Controller, Get, HttpCode, Inject, Post } from "@nestjs/common";
import { AuthService } from "./auth.service";
import { CurrentUser, Public } from "./guards";
import type { Session } from "./token";

@Controller("auth")
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Public()
  @Post("register")
  register(@Body() body: unknown) {
    return this.auth.register(body);
  }

  @Public()
  @Post("login")
  @HttpCode(200)
  login(@Body() body: unknown) {
    return this.auth.login(body);
  }

  @Get("me")
  me(@CurrentUser() user: Session) {
    return { id: user.sub, email: user.email, role: user.role };
  }
}
