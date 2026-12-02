import "reflect-metadata";
import { config } from "dotenv";
import { resolve } from "path";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import { configureProxyTrust } from "./common/proxy";
import { jwtSecret } from "./auth/token";

config({ path: resolve(__dirname, "../../../.env") });
config({ path: resolve(__dirname, "../../.env") });

async function bootstrap() {
  jwtSecret(); // refuse to start without a real secret
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureProxyTrust(app);
  const origin = process.env.WEB_ORIGIN || "http://localhost:3015";
  const origins = Array.from(new Set([origin, origin.replace("localhost", "127.0.0.1"), origin.replace("127.0.0.1", "localhost"), "http://localhost:3015", "http://127.0.0.1:3015"]));
  app.enableCors({ origin: origins, credentials: true });
  const port = Number(process.env.API_PORT || process.env.PORT || 4005);
  await app.listen(port, "0.0.0.0");
  console.log(`Lease OS API on :${port} (CORS ${origins.join(", ")})`);
}

bootstrap();
