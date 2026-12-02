import { describe, it, expect, vi } from "vitest";
import { buildServer, type Deps } from "../server.js";
import { PdfProcessingError } from "../ingest/pdfErrors.js";
import { CheckUnavailableError } from "../compliance/runCheck.js";

const KEY = "test-key-123";
const DOC = "0b9a1f6e-6c1c-4a8e-9b53-0d6b6a1f2c11";

const makeDeps = (over: Partial<Deps> = {}): Deps => ({ index: vi.fn(async () => ({ documentId: DOC, chunkCount: 10, alreadyExisted: false })), check: vi.fn(async (documentId) => ({ documentId, decision: "approved", score: 100, reasons: [], runId: 1, results: [], rules: [] }) as any), ping: vi.fn(async () => 1), stats: vi.fn(async (days: number) => ({ windowDays: days, totalChecks: 0 }) as any), remove: vi.fn(async () => true), ...over });

const upload = (mimetype = "application/pdf", field = "file") => {
  const boundary = "----b";
  const payload = `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="a.pdf"\r\nContent-Type: ${mimetype}\r\n\r\n%PDF-fake\r\n--${boundary}--\r\n`;
  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}`, "x-api-key": KEY } };
};

const server = (deps = makeDeps()) => buildServer(deps, { apiKey: KEY });

describe("auth", () => {
  it("leaves /health open", async () => {
    expect((await server().inject("/health")).statusCode).toBe(200);
  });
  it("rejects missing and wrong keys, accepts the right one", async () => {
    const app = server();
    const body = { rules: undefined };
    expect((await app.inject({ method: "POST", url: `/documents/${DOC}/check`, payload: body })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: `/documents/${DOC}/check`, payload: body, headers: { "x-api-key": "wrong-key-xxx" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: `/documents/${DOC}/check`, payload: body, headers: { "x-api-key": KEY } })).statusCode).toBe(200);
  });
});

describe("POST /documents", () => {
  it("201 for a new document, 200 when it already existed", async () => {
    const created = await server().inject({ method: "POST", url: "/documents", ...upload() });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ documentId: DOC, chunkCount: 10 });

    const again = server(makeDeps({ index: async () => ({ documentId: DOC, chunkCount: 10, alreadyExisted: true }) }));
    expect((await again.inject({ method: "POST", url: "/documents", ...upload() })).statusCode).toBe(200);
  });
  it("415 for a non-PDF upload", async () => {
    expect((await server().inject({ method: "POST", url: "/documents", ...upload("text/plain") })).statusCode).toBe(415);
  });
  it("400 when the multipart body has no file", async () => {
    const res = await server().inject({ method: "POST", url: "/documents", ...upload("application/pdf", "other") });
    expect([400]).toContain(res.statusCode);
  });
  it("maps PDF problems to 4xx with the error code (never a 500)", async () => {
    const deps = (code: PdfProcessingError["code"]) =>
      makeDeps({
        index: async () => {
          throw new PdfProcessingError("x", code);
        },
      });
    expect((await server(deps("NO_EXTRACTABLE_TEXT")).inject({ method: "POST", url: "/documents", ...upload() })).json()).toMatchObject({ error: "NO_EXTRACTABLE_TEXT" });
    expect((await server(deps("NO_EXTRACTABLE_TEXT")).inject({ method: "POST", url: "/documents", ...upload() })).statusCode).toBe(422);
    expect((await server(deps("INVALID_PDF")).inject({ method: "POST", url: "/documents", ...upload() })).statusCode).toBe(400);
  });
  it("hides internal error details", async () => {
    const res = await server(
      makeDeps({
        index: async () => {
          throw new Error("password=hunter2 at db host");
        },
      }),
    ).inject({ method: "POST", url: "/documents", ...upload() });
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain("hunter2");
  });
});

describe("POST /documents/:id/check", () => {
  const post = (app: ReturnType<typeof server>, url: string, payload: unknown) => app.inject({ method: "POST", url, payload: payload as object, headers: { "x-api-key": KEY } });

  it("400 for a bad id or malformed rules", async () => {
    const app = server();
    expect((await post(app, "/documents/not-a-uuid/check", {})).statusCode).toBe(400);
    expect((await post(app, `/documents/${DOC}/check`, { rules: [{ id: "R1" }] })).statusCode).toBe(400);
    expect((await post(app, `/documents/${DOC}/check`, { rules: [] })).statusCode).toBe(400);
  });
  it("passes admin rules through to the check", async () => {
    const deps = makeDeps();
    const rule = { id: "X1", title: "t", question: "q", requirement: "r", severity: "critical" };
    expect((await post(server(deps), `/documents/${DOC}/check`, { rules: [rule] })).statusCode).toBe(200);
    expect(deps.check).toHaveBeenCalledWith(DOC, [rule]);
  });

  it("503 with Retry-After when the AI provider is unavailable", async () => {
    const app = server(
      makeDeps({
        check: async () => {
          throw new CheckUnavailableError("7 of 8 rules failed");
        },
      }),
    );
    const res = await post(app, `/documents/${DOC}/check`, {});
    expect(res.statusCode).toBe(503);
    expect(res.headers["retry-after"]).toBe("30");
    expect(res.json()).toMatchObject({ error: "UPSTREAM_UNAVAILABLE" });
  });

  it("GET /stats needs the key, validates days, and passes it through", async () => {
    const deps = makeDeps();
    const app = server(deps);
    expect((await app.inject("/stats")).statusCode).toBe(401);
    expect((await app.inject({ url: "/stats?days=abc", headers: { "x-api-key": KEY } })).statusCode).toBe(400);
    expect((await app.inject({ url: "/stats?days=30", headers: { "x-api-key": KEY } })).json()).toMatchObject({ windowDays: 30 });
    expect(deps.stats).toHaveBeenCalledWith(30);
  });
});

describe("DELETE /documents/:id", () => {
  it("needs the service key", async () => {
    const deps = makeDeps();
    const app = server(deps);
    expect((await app.inject({ method: "DELETE", url: `/documents/${DOC}` })).statusCode).toBe(401);
    expect((await app.inject({ method: "DELETE", url: `/documents/${DOC}`, headers: { "x-api-key": "wrong-key-xxx" } })).statusCode).toBe(401);
    expect(deps.remove).not.toHaveBeenCalled();
  });
  it("deletes with the key, and is idempotent when the document is already gone", async () => {
    const deps = makeDeps();
    const ok = await server(deps).inject({ method: "DELETE", url: `/documents/${DOC}`, headers: { "x-api-key": KEY } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ deleted: true });
    expect(deps.remove).toHaveBeenCalledWith(DOC);
    const gone = await server(makeDeps({ remove: async () => false })).inject({ method: "DELETE", url: `/documents/${DOC}`, headers: { "x-api-key": KEY } });
    expect(gone.statusCode).toBe(200);
    expect(gone.json()).toEqual({ deleted: false });
  });
  it("400 for an id that is not a uuid", async () => {
    expect((await server().inject({ method: "DELETE", url: "/documents/nope", headers: { "x-api-key": KEY } })).statusCode).toBe(400);
  });
});
