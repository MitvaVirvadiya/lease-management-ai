import { css } from "styled-system/css";
import { DocumentTable, Pager } from "@/components/compliance/DocumentTable";
import { UploadBox } from "@/components/compliance/UploadBox";
import { eyebrow, muted, pageTitle, panel, SeverityTag } from "@/components/compliance/labels";
import type { DocList, Quota, UserRule } from "@/lib/compliance-types";
import { serverApi } from "@/lib/server-api";

export const metadata = { title: "My leases · Lease OS" };
const PAGE = 20;

export default async function CompliancePage({ searchParams }: { searchParams: Promise<{ offset?: string }> }) {
  const offset = Math.max(0, Number((await searchParams).offset) || 0);
  const [list, rules, quota] = await Promise.all([serverApi<DocList>(`/compliance/documents?limit=${PAGE}&offset=${offset}`), serverApi<UserRule[]>("/rules"), serverApi<Quota>("/compliance/quota").catch(() => null)]); // the counter is a convenience: if it cannot be loaded the page still works

  return (
    <div className={css({ maxW: "980px", mx: "auto", display: "grid", gap: "28px" })}>
      <header>
        <p className={eyebrow}>Lease compliance</p>
        <h1 className={pageTitle}>Is this lease safe to sign?</h1>
        <p className={muted} style={{ maxWidth: "62ch" }}>
          Upload a lease PDF. It is read, compared with the rulebook below, and you get a decision with the exact lines of the lease behind every answer.
        </p>
      </header>

      <UploadBox quota={quota} />

      <section aria-labelledby="mine-h">
        <h2 id="mine-h" className={css({ fontFamily: "clause", fontSize: "22px", mb: "12px" })}>
          Your leases
        </h2>
        <DocumentTable list={list} empty="Nothing here yet. Your uploaded leases and their results will be listed here." />
        <Pager list={list} href={(o) => `/compliance?offset=${o}`} />
      </section>

      <details className={panel}>
        <summary className={css({ cursor: "pointer", fontSize: "14px" })}>The rules every lease is checked against ({rules.length})</summary>
        <ul className={css({ display: "grid", gap: "10px", mt: "14px" })}>
          {rules.map((r) => (
            <li key={r.id} className={css({ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "baseline" })}>
              <span className={css({ fontFamily: "mono", fontSize: "12px", color: "foil" })}>{r.id}</span>
              <strong className={css({ fontSize: "14px" })}>{r.title}</strong>
              <SeverityTag severity={r.severity} />
              <span className={muted} style={{ flexBasis: "100%" }}>
                {r.requirement}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
