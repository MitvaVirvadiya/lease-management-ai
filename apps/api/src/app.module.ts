import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AuthController } from "./auth/auth.controller";
import { AuthService } from "./auth/auth.service";
import { AuthGuard, RolesGuard } from "./auth/guards";
import { ChatController } from "./chat/chat.controller";
import { ChatService } from "./chat/chat.service";
import { ExtractService } from "./extract/extract.service";
import { LeasesController } from "./leases/leases.controller";
import { LeasesService } from "./leases/leases.service";

@Module({
  controllers: [LeasesController, ChatController, AuthController],
  providers: [
    LeasesService,
    ExtractService,
    ChatService,
    AuthService,
    // order matters: first prove who you are, then check the role
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
