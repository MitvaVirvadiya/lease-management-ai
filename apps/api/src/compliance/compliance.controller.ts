import { ArgumentsHost, BadRequestException, Catch, Controller, Delete, ExceptionFilter, Get, HttpCode, Inject, Param, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { memoryStorage } from "multer";
import { z } from "zod";
import { CurrentUser, Roles } from "../auth/guards";
import type { Session } from "../auth/token";
import { UpstreamUnavailableException } from "./agents.client";
import { ComplianceService, MAX_PDF_BYTES } from "./compliance.service";

/** Adds `Retry-After` to the 503 sent when the AI side is down, so a client knows when to try again. */
@Catch(UpstreamUnavailableException)
export class UpstreamUnavailableFilter implements ExceptionFilter {
  catch(e: UpstreamUnavailableException, host: ArgumentsHost) {
    host.switchToHttp().getResponse<Response>().status(503).set("Retry-After", "30").json({ statusCode: 503, error: "Service Unavailable", message: e.message });
  }
}

const Paging = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).default(0) });
const UserList = Paging;
const AdminList = Paging.extend({ decision: z.enum(["approved", "human_review", "rejected", "unchecked"]).optional() });

function query<T>(schema: z.ZodType<T>, q: unknown): T {
  const r = schema.safeParse(q);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

/** Every route here works on "my" documents. The user always comes from the verified token, never from the request. */
@Controller("compliance")
export class ComplianceController {
  constructor(@Inject(ComplianceService) private readonly svc: ComplianceService) {}

  @Post("documents")
  @UseInterceptors(FileInterceptor("file", { storage: memoryStorage(), limits: { fileSize: MAX_PDF_BYTES, files: 1 } }))
  async upload(@UploadedFile() file: { buffer: Buffer; originalname: string } | undefined, @CurrentUser() user: Session, @Res({ passthrough: true }) res: Response) {
    const { doc, created } = await this.svc.upload(user, file);
    res.status(created ? 201 : 200); // 200 = you already had this exact file
    return doc;
  }

  /** How many of today's uploads are used (the cap is shared by all users). Any logged-in user may read it; it is only a count. */
  @Get("quota")
  quota() {
    return this.svc.quota();
  }

  @Get("documents")
  list(@Query() q: unknown, @CurrentUser() user: Session) {
    return this.svc.list({ ownerId: user.sub, ...query(UserList, q) });
  }

  @Get("documents/:id")
  one(@Param("id") id: string, @CurrentUser() user: Session) {
    return this.svc.getOne(user, id);
  }

  @Get("documents/:id/pdf")
  async pdf(@Param("id") id: string, @CurrentUser() user: Session, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    res.set({ "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store", "Content-Security-Policy": "sandbox" }); // a PDF must never run as a page
    return this.svc.pdf(user, id);
  }

  /** Owner only (an admin gets 404 for someone else's document, like every other owner-only route). 204 on success; 502 and nothing lost if a copy could not be removed: retry. */
  @Delete("documents/:id")
  @HttpCode(204)
  async remove(@Param("id") id: string, @CurrentUser() user: Session): Promise<void> {
    await this.svc.remove(user, id);
  }

  @Post("documents/:id/check")
  check(@Param("id") id: string, @CurrentUser() user: Session) {
    return this.svc.check(user, id);
  }
}

/** Admin: every user's documents with owner and latest status. Read-only. */
@Roles("admin")
@Controller("admin/compliance")
export class AdminComplianceController {
  constructor(@Inject(ComplianceService) private readonly svc: ComplianceService) {}

  @Get("documents")
  list(@Query() q: unknown) {
    return this.svc.list(query(AdminList, q));
  }
}

