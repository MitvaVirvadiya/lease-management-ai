import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmDeleteText, deleteDocument } from "../delete-document";

const stub = (status: number, body?: unknown) => {
  const f = vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", f);
  return f;
};
afterEach(() => vi.unstubAllGlobals());

describe("deleteDocument", () => {
  it("sends DELETE through the proxy and reports success on 204", async () => {
    const f = stub(204);
    expect(await deleteDocument("abc")).toBeNull();
    expect(f).toHaveBeenCalledWith("/api/proxy/compliance/documents/abc", expect.objectContaining({ method: "DELETE" }));
  });
  it("a failure says the lease was NOT deleted", async () => {
    stub(502, { message: "The file could not be deleted right now." });
    expect(await deleteDocument("abc")).toMatch(/could not be deleted right now.*not deleted/);
  });
  it("404 is explained, a network error too", async () => {
    stub(404, { message: "Document not found" });
    expect(await deleteDocument("abc")).toMatch(/not found/);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await deleteDocument("abc")).toMatch(/Could not reach the server/);
  });
  it("the confirmation names the file", () => {
    expect(confirmDeleteText("a.pdf")).toContain('"a.pdf"');
  });
});
