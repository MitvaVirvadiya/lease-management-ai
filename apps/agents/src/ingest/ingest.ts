import { createHash } from "node:crypto";
import { extractTextFromPdf } from "./extractPdf.js";
import { getPdfStats, judgePdfQuality } from "./pdfQuality.js";

export type IngestedPage = { pageNumber: number; text: string };

export type IngestedDocument = {
  /** sha256 of the raw bytes: the same file uploaded twice gets the same id (idempotent ingest). */
  contentHash: string;
  totalPages: number;
  pages: IngestedPage[];
};

// A line that repeats on at least this share of pages is a header/footer, not lease content.
const REPEAT_RATIO = 0.6;

// "Page 3", "Page 3 of 10", "3/10": digits vary per page, so mask them before comparing lines.
const fingerprint = (line: string) => line.replace(/\d+/g, "#").trim();

export const cleanPageText = (raw: string) =>
  raw
    .replace(/\r\n?/g, "\n")
    .replace(/(\w)-\n(\w)/g, "$1$2") // re-join words hyphenated across a line break
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** Drop lines that repeat across pages (running headers, footers, page numbers). Needs 3+ pages to judge. */
export const stripRepeatedLines = (pages: string[]): string[] => {
  if (pages.length < 3) return pages;

  const pagesSeenOn = new Map<string, number>();
  for (const page of pages) {
    const unique = new Set(page.split("\n").map(fingerprint).filter(Boolean));
    for (const key of unique) pagesSeenOn.set(key, (pagesSeenOn.get(key) ?? 0) + 1);
  }

  const threshold = Math.ceil(pages.length * REPEAT_RATIO);
  return pages.map((page) =>
    page
      .split("\n")
      .filter((line) => (pagesSeenOn.get(fingerprint(line)) ?? 0) < threshold)
      .join("\n")
      .trim(),
  );
};

/** PDF bytes in, clean per-page text out. Throws PdfProcessingError for bad or unreadable files. */
export const ingestPdf = async (pdfBytes: Buffer): Promise<IngestedDocument> => {
  const { totalPages, text } = await extractTextFromPdf(pdfBytes);

  // Judge quality on the raw text, before cleaning, so a scanned file is rejected for what it is.
  const stats = getPdfStats(text, totalPages);
  judgePdfQuality(stats.totalCharacters, stats.avgCharacters);

  const cleaned = stripRepeatedLines(text.map(cleanPageText));

  return { contentHash: createHash("sha256").update(pdfBytes).digest("hex"), totalPages, pages: cleaned.map((pageText, i) => ({ pageNumber: i + 1, text: pageText })) };
};
