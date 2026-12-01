import Link from "next/link";
import { css, cx } from "styled-system/css";
import { DocumentTable, Pager } from "@/components/compliance/DocumentTable";
import { eyebrow, linkStyle, muted, pageTitle } from "@/components/compliance/labels";
import type { DocList } from "@/lib/compliance-types";
import { serverApi } from "@/lib/server-api";

export const metadata = { title: "All leases · Lease OS" };
const PAGE = 25;
const FILTERS = [
  { key: "", label: "All" },
  { key: "approved", label: "No issues found" },
  { key: "human_review", label: "Needs review" },
  { key: "rejected", label: "Rejected" },
  { key: "unchecked", label: "Not checked" },
];

export default async function AdminDocumentsPage({ searchParams }: { searchParams: Promise<{ decision?: string; offset?: string }> }) {
  const q = await searchParams;
  const decision = FILTERS.some((f) => f.key && f.key === q.decision) ? q.decision! : "";
  const offset = Math.max(0, Number(q.offset) || 0);
  const list = await serverApi<DocList>(`/admin/compliance/documents?limit=${PAGE}&offset=${offset}${decision ? `&decision=${decision}` : ""}`);
  const href = (o: number, d = decision) => `/admin/documents?${new URLSearchParams({ ...(d ? { decision: d } : {}), ...(o ? { offset: String(o) } : {}) })}`;

  return (
    <div className={css({ maxW: "1100px", mx: "auto", display: "grid", gap: "18px" })}>
      <header>
        <p className={eyebrow}>Administration</p>
        <h1 className={pageTitle}>All leases</h1>
        <p className={muted}>Every user's uploads with their latest result. You can read any lease and result; only the owner can run a check.</p>
      </header>

      <nav aria-label="Filter by result" className={css({ display: "flex", flexWrap: "wrap", gap: "8px" })}>
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={href(0, f.key)}
            aria-current={f.key === decision ? "page" : undefined}
            className={cx(css({ px: "12px", py: "6px", fontSize: "13px", borderWidth: "1px", borderStyle: "solid", borderColor: "rgba(196,165,116,0.35)", textDecoration: "none", color: "foil" }), f.key === decision && css({ bg: "wax", color: "vellum", borderColor: "wax" }))}
          >
            {f.label}
          </Link>
        ))}
      </nav>

      <DocumentTable list={list} showOwner empty="No leases match this filter." />
      <Pager list={list} href={(o) => href(o)} />
      <p className={muted}>
        Need to change what leases are checked against? <Link href="/admin/rules" className={linkStyle}>Open the rulebook</Link>.
      </p>
    </div>
  );
}
