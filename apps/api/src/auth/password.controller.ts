import { Body, Controller, HttpCode, Inject, Param, ParseUUIDPipe, Post } from "@nestjs/common";
import { CurrentUser, Public, Roles } from "./guards";
import { PasswordService } from "./password.service";
import type { Session } from "./token";

@Controller("auth")
export class PasswordController {
  constructor(@Inject(PasswordService) private readonly passwords: PasswordService) {}

  @Post("change-password")
  @HttpCode(200)
  change(@Body() body: unknown, @CurrentUser() user: Session) {
    return this.passwords.change(user.sub, body);
  }

  @Public()
  @Post("reset-password")
  @HttpCode(200)
  reset(@Body() body: unknown) {
    return this.passwords.reset(body);
  }
}

/** Admin only. The response holds the one-time token: show it once, never log it. */
@Roles("admin")
@Controller("admin/users")
export class AdminUsersController {
  constructor(@Inject(PasswordService) private readonly passwords: PasswordService) {}

  @Post(":id/reset-token")
  issue(@Param("id", new ParseUUIDPipe()) id: string, @CurrentUser() admin: Session) {
    return this.passwords.issue(id, admin.sub);
  }
}
