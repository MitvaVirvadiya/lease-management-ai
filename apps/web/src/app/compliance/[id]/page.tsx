import Link from "next/link";
import { css } from "styled-system/css";
import { DeleteButton } from "@/components/compliance/DeleteButton";
import { CheckPanel } from "@/components/compliance/CheckPanel";
import { ResultView } from "@/components/compliance/ResultView";
import { DecisionBadge, eyebrow, kb, linkStyle, muted, pageTitle, panel, when } from "@/components/compliance/labels";
import type { DocDetail } from "@/lib/compliance-types";
import { serverApi } from "@/lib/server-api";

type Detail = DocDetail & { isOwner: boolean; owner?: { email: string } };

export default async function LeasePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ check?: string; retry?: string; existing?: string }> }) {
  const { id } = await params;
  const q = await searchParams;
  const doc = await serverApi<Detail>(`/compliance/documents/${encodeURIComponent(id)}`);
  const shown = doc.checks.find((c) => c.id === q.check) ?? doc.checks[0]; // newest first
  const pdf = `/api/proxy/compliance/documents/${doc.id}/pdf`;

  return (
    <div className={css({ maxW: "980px", mx: "auto", display: "grid", gap: "24px" })}>
      <p>
        <Link href={doc.isOwner ? "/compliance" : "/admin/documents"} className={linkStyle}>
          ← {doc.isOwner ? "My leases" : "All leases"}
        </Link>
      </p>

      <header>
        <p className={eyebrow}>{doc.isOwner ? "Lease" : `Lease of ${doc.owner?.email ?? "another user"}`}</p>
        <h1 className={pageTitle} style={{ wordBreak: "break-word" }}>
          {doc.filename}
        </h1>
        <p className={muted}>
          {kb(doc.sizeBytes)} · uploaded {when(doc.createdAt)} ·{" "}
          <a href={pdf} target="_blank" rel="noreferrer" className={linkStyle}>
            Open the PDF
          </a>
        </p>
        {q.existing === "1" && (
          <p role="status" className={css({ mt: "10px", color: "foil", fontSize: "13px" })}>
            You had already uploaded this exact file, so it was not checked again. Use the button below to check it again.
          </p>
        )}
      </header>

      {doc.isOwner && <CheckPanel id={doc.id} hasChecks={doc.checks.length > 0} failedBefore={q.retry === "1" && doc.checks.length === 0} />}

      {doc.isOwner && <DeleteButton id={doc.id} filename={doc.filename} redirectTo="/compliance" />}

      {shown ? <ResultView check={shown} /> : <p className={muted}>{doc.isOwner ? "This lease has not been checked yet." : "This lease has not been checked yet by its owner."}</p>}

      {doc.checks.length > 1 && (
        <section aria-labelledby="hist-h" className={panel}>
          <h2 id="hist-h" className={css({ fontFamily: "clause", fontSize: "18px", mb: "10px" })}>
            Earlier checks
          </h2>
          <p className={muted} style={{ marginBottom: 10 }}>
            Each check is kept with the exact rules it ran with, so an old result is never changed by a later rulebook edit.
          </p>
          <ul className={css({ display: "grid", gap: "8px" })}>
            {doc.checks.map((c) => (
              <li key={c.id} className={css({ display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "center", fontSize: "13px" })}>
                <Link href={`/compliance/${doc.id}?check=${c.id}`} className={linkStyle} aria-current={c.id === shown?.id ? "true" : undefined}>
                  {when(c.createdAt)}
                </Link>
                <DecisionBadge decision={c.decision} />
                <span className={muted}>{c.score}/100</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
