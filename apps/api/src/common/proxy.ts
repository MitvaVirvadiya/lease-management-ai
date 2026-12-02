import type { NestExpressApplication } from "@nestjs/platform-express";

/**
 * The API sits behind exactly one proxy (Caddy), which appends the address it saw to X-Forwarded-For.
 * `trust proxy = 1` makes req.ip that LAST entry; anything the client put earlier in the header is ignored,
 * so it cannot be spoofed to dodge the rate limit. Do not raise this number without adding a proxy.
 */
export const configureProxyTrust = (app: NestExpressApplication) => app.set("trust proxy", 1);
