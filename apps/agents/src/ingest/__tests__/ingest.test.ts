import { describe, it, expect } from "vitest";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { ingestPdf, cleanPageText, stripRepeatedLines } from "../ingest.js";

const fixture = (name: string) => readFile(resolve(process.cwd(), "docs", name));

describe("ingestPdf", () => {
  it("returns numbered pages without the repeated header", async () => {
    const doc = await ingestPdf(await fixture("Lease_Agreement_Dummy.pdf"));

    expect(doc.pages).toHaveLength(doc.totalPages);
    expect(doc.pages.map((p) => p.pageNumber)).toEqual([1, 2, 3]);
    for (const page of doc.pages) expect(page.text).not.toContain("SAMPLE / NOT LEGAL");
    expect(doc.pages[0]!.text).toContain("RESIDENTIAL LEASE AGREEMENT");
  });

  it("gives the same hash for the same bytes", async () => {
    const bytes = await fixture("Lease_Agreement_Dummy.pdf");
    expect((await ingestPdf(bytes)).contentHash).toBe((await ingestPdf(bytes)).contentHash);
  });

  it("still rejects bad files", async () => {
    await expect(ingestPdf(await fixture("Scanned_Lease.pdf"))).rejects.toMatchObject({ code: "NO_EXTRACTABLE_TEXT" });
    await expect(ingestPdf(await fixture("Footer_Only.pdf"))).rejects.toMatchObject({ code: "LOW_TEXT_DENSITY" });
  });
});

describe("cleanPageText", () => {
  it("joins hyphenated line breaks and collapses spaces", () => {
    expect(cleanPageText("the ten-\nant   pays\r\n\r\n\r\n\r\nrent")).toBe("the tenant pays\n\nrent");
  });
});

describe("stripRepeatedLines", () => {
  it("keeps everything when there are fewer than 3 pages", () => {
    expect(stripRepeatedLines(["Header 1\nA", "Header 2\nB"])).toEqual(["Header 1\nA", "Header 2\nB"]);
  });

  it("removes a line that repeats with changing page numbers", () => {
    const pages = ["Acme Lease Page 1\nRent is 5000.", "Acme Lease Page 2\nDeposit is 10000.", "Acme Lease Page 3\nNotice is 90 days."];
    expect(stripRepeatedLines(pages)).toEqual(["Rent is 5000.", "Deposit is 10000.", "Notice is 90 days."]);
  });
});
