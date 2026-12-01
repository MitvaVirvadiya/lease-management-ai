import { Body, Controller, Get, Inject, Param, Patch, Post } from "@nestjs/common";
import { CurrentUser, Roles } from "../auth/guards";
import type { Session } from "../auth/token";
import { RulesService } from "./rules.service";

/** Any logged-in user: which rules their lease will be checked against (read-only, active rules only). */
@Controller("rules")
export class RulesController {
  constructor(@Inject(RulesService) private readonly rules: RulesService) {}

  @Get()
  active() {
    return this.rules.activeForUsers();
  }
}

/** Admin only: the full rulebook, including inactive rules. Rules are deactivated, never deleted. */
@Roles("admin")
@Controller("admin/rules")
export class AdminRulesController {
  constructor(@Inject(RulesService) private readonly rules: RulesService) {}

  @Get()
  all() {
    return this.rules.listAll();
  }

  @Post()
  create(@Body() body: unknown, @CurrentUser() user: Session) {
    return this.rules.create(body, user.sub);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: unknown, @CurrentUser() user: Session) {
    return this.rules.update(id, body, user.sub);
  }
}
