import { describe, it, expect } from "vitest";
import { chunkLease, isHeading, MAX_CHARS } from "../chunkLease.js";

const pages = (...texts: string[]) => texts.map((text, i) => ({ pageNumber: i + 1, text }));

describe("isHeading", () => {
  it("accepts numbered and schedule headings in caps", () => {
    expect(isHeading("5. UTILITIES AND MAINTENANCE")).toBe(true);
    expect(isHeading("SCHEDULE A - CONDITION AND INVENTORY")).toBe(true);
  });
  it("rejects normal sentences and dates", () => {
    expect(isHeading("1 December 2026 is the start date")).toBe(false);
    expect(isHeading("LANDLORD TENANT")).toBe(false);
  });
});

describe("chunkLease", () => {
  it("makes one chunk per short clause and repeats the heading", () => {
    const chunks = chunkLease(pages("1. RENT\nTenant pays 5000 monthly.\n2. DEPOSIT\nDeposit is 10000."));
    expect(chunks.map((c) => c.heading)).toEqual(["1. RENT", "2. DEPOSIT"]);
    expect(chunks[0]!.text).toBe("1. RENT\nTenant pays 5000 monthly.");
    expect(chunks.map((c) => c.chunkIndex)).toEqual([0, 1]);
  });

  it("never mixes two clauses in one chunk", () => {
    const chunks = chunkLease(pages("1. RENT\nRent text.\n2. NOTICE\nNotice text."));
    expect(chunks.every((c) => !(c.text.includes("Rent text") && c.text.includes("Notice text")))).toBe(true);
  });

  it("splits a long clause, keeps every chunk under the limit, and overlaps the boundary", () => {
    const sentences = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} about the tenant duties.`);
    const chunks = chunkLease(pages(`7. DUTIES\n${sentences.join("\n")}`));
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(MAX_CHARS);
    const lastOfFirst = sentences.find((s) => chunks[0]!.text.endsWith(s))!;
    expect(chunks[1]!.text).toContain(lastOfFirst); // overlap
    for (const s of sentences) expect(chunks.some((c) => c.text.includes(s))).toBe(true); // nothing lost
  });

  it("records the page range a clause spans", () => {
    const chunks = chunkLease(pages("3. TERM\nStarts here.", "continues on page two."));
    expect(chunks[0]).toMatchObject({ pageStart: 1, pageEnd: 2 });
  });

  it("cuts a single huge line at word boundaries", () => {
    const chunks = chunkLease(pages(`1. X\n${"word ".repeat(1000)}`));
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(MAX_CHARS);
  });

  it("keeps text before the first heading under an empty heading", () => {
    const chunks = chunkLease(pages("Preamble text.\n1. RENT\nRent."));
    expect(chunks[0]).toMatchObject({ heading: "", text: "Preamble text." });
  });
});
