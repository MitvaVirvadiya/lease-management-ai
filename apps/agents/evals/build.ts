import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { BASE, VARIANTS, type ClauseKey, type Variant } from "./variants.js";

const outDir = resolve(import.meta.dirname, "leases");
const ORDER: ClauseKey[] = ["parties", "term", "rent", "deposit", "maintenance", "entry", "termination", "law", "general"];

const leaseText = (v: Variant) => {
  const clauses: string[] = [];
  for (const key of ORDER) {
    const override = v.clauses[key];
    if (override === null) continue;
    const base = BASE[key]!;
    clauses.push(override ?? `${base[0]}\n${base[1]}`);
  }
  clauses.push(...(v.extraClauses ?? []));
  return ["RESIDENTIAL LEASE AGREEMENT", ...clauses].join("\n");
};

async function toPdf(text: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const [W, H, M, SIZE, LEAD] = [595, 842, 56, 10, 15];

  // wrap every paragraph to the page width
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, SIZE) > W - 2 * M) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }

  const perPage = Math.floor((H - 2 * M - 30) / LEAD);
  const pages = Math.max(1, Math.ceil(lines.length / perPage));
  for (let p = 0; p < pages; p++) {
    const page = pdf.addPage([W, H]);
    page.drawText(`SAMPLE LEASE FOR SOFTWARE TESTING - NOT LEGAL ADVICE   Page ${p + 1}`, { x: M, y: H - M + 10, size: 8, font });
    lines.slice(p * perPage, (p + 1) * perPage).forEach((l, i) => page.drawText(l, { x: M, y: H - M - 20 - i * LEAD, size: SIZE, font }));
  }
  return pdf.save();
}

await mkdir(outDir, { recursive: true });
for (const v of VARIANTS) await writeFile(resolve(outDir, `${v.id}.pdf`), await toPdf(leaseText(v)));
console.log(`built ${VARIANTS.length} leases in ${outDir}`);
