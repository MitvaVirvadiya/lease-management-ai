import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { AuthController } from "./auth/auth.controller";
import { AdminUsersController, PasswordController } from "./auth/password.controller";
import { PasswordService } from "./auth/password.service";
import { AuthService } from "./auth/auth.service";
import { RateLimitService } from "./auth/rate-limit";
import { AuthGuard, RolesGuard } from "./auth/guards";
import { AGENTS_CLIENT, HttpAgentsClient } from "./compliance/agents.client";
import { AdminComplianceController, ComplianceController, UpstreamUnavailableFilter } from "./compliance/compliance.controller";
import { ComplianceService } from "./compliance/compliance.service";
import { FILE_STORE, S3FileStore } from "./compliance/file-store";
import { ChatController } from "./chat/chat.controller";
import { ChatService } from "./chat/chat.service";
import { ExtractService } from "./extract/extract.service";
import { LeasesController } from "./leases/leases.controller";
import { LeasesService } from "./leases/leases.service";
import { AdminRulesController, RulesController } from "./rules/rules.controller";
import { RulesService } from "./rules/rules.service";

@Module({
  controllers: [LeasesController, ChatController, AuthController, PasswordController, AdminUsersController, RulesController, AdminRulesController, ComplianceController, AdminComplianceController],
  providers: [
    LeasesService,
    ExtractService,
    ChatService,
    AuthService,
    RateLimitService,
    PasswordService,
    RulesService,
    ComplianceService,
    // both are built from env at startup: a missing S3_BUCKET stops the API at boot instead of failing on the first upload
    { provide: FILE_STORE, useFactory: () => S3FileStore.fromEnv() },
    { provide: AGENTS_CLIENT, useFactory: () => HttpAgentsClient.fromEnv() },
    { provide: APP_FILTER, useClass: UpstreamUnavailableFilter },
    // order matters: first prove who you are, then check the role
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
