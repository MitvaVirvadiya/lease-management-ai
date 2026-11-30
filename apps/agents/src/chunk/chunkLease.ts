import type { IngestedPage } from "../ingest/ingest.js";

export type Chunk = {
  chunkIndex: number;
  heading: string;
  /** Heading + body. This exact string is what gets embedded and what the LLM later reads. */
  text: string;
  pageStart: number;
  pageEnd: number;
};

// ~1200 characters is roughly 300 tokens: one clause or two, small enough that a vector stays "about one thing".
export const MAX_CHARS = 1200;
// The tail of a chunk is repeated at the head of the next one so a sentence cut at the boundary is still seen whole.
export const OVERLAP_CHARS = 150;

type Unit = { text: string; page: number };
type Section = { heading: string; units: Unit[] };

const hasLowercase = (line: string) => /[a-z]/.test(line);

/** Lease headings are ALL CAPS: "5. UTILITIES AND MAINTENANCE", "SCHEDULE A - CONDITION". */
export const isHeading = (line: string) => !hasLowercase(line) && (/^\d+(\.\d+)*[.)]?\s+\S/.test(line) || /^(SCHEDULE|ANNEXURE|ARTICLE|EXHIBIT)\b/.test(line));

const splitIntoSections = (pages: IngestedPage[]): Section[] => {
  const sections: Section[] = [{ heading: "", units: [] }];
  for (const { pageNumber, text } of pages) {
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      if (isHeading(line)) sections.push({ heading: line, units: [] });
      else sections[sections.length - 1]!.units.push({ text: line, page: pageNumber });
    }
  }
  return sections.filter((s) => s.units.length > 0);
};

/** A single line longer than the limit (rare) is cut at a word boundary so no chunk can exceed MAX_CHARS. */
const hardSplit = (unit: Unit, max: number): Unit[] => {
  const out: Unit[] = [];
  let rest = unit.text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(" ", max);
    if (cut <= 0) cut = max;
    out.push({ text: rest.slice(0, cut).trim(), page: unit.page });
    rest = rest.slice(cut).trim();
  }
  out.push({ text: rest, page: unit.page });
  return out;
};

const joinText = (heading: string, units: Unit[]) => {
  const body = units.map((u) => u.text).join(" ");
  return heading ? `${heading}\n${body}` : body;
};

/**
 * Clause-aware chunking: never mix two clauses in one chunk, and only split inside a clause when it is too long.
 * Each chunk repeats its heading, so "5. UTILITIES AND MAINTENANCE" travels with its text into the embedding.
 */
export const chunkLease = (pages: IngestedPage[], opts: { maxChars?: number; overlapChars?: number } = {}): Chunk[] => {
  const max = opts.maxChars ?? MAX_CHARS;
  const overlap = opts.overlapChars ?? OVERLAP_CHARS;
  const chunks: Chunk[] = [];

  for (const section of splitIntoSections(pages)) {
    const budget = max - (section.heading.length + 1);
    const units = section.units.flatMap((u) => hardSplit(u, budget));

    let current: Unit[] = [];
    let size = 0;
    let carried = 0; // how many leading units of `current` are overlap copied from the previous chunk

    const flush = () => {
      if (current.length === carried) return; // nothing new beyond the overlap
      chunks.push({ chunkIndex: chunks.length, heading: section.heading, text: joinText(section.heading, current), pageStart: current[0]!.page, pageEnd: current.at(-1)!.page });
    };

    for (const unit of units) {
      if (size + unit.text.length + 1 > budget && current.length > carried) {
        flush();
        // seed the next chunk with the tail of this one, up to `overlap` characters
        const tail: Unit[] = [];
        let tailSize = 0;
        for (let i = current.length - 1; i >= 0 && tailSize + current[i]!.text.length <= overlap; i--) {
          tail.unshift(current[i]!);
          tailSize += current[i]!.text.length + 1;
        }
        current = tail;
        carried = tail.length;
        size = tailSize;
      }
      current.push(unit);
      size += unit.text.length + 1;
    }
    flush();
  }
  return chunks;
};
