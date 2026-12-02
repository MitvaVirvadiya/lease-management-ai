import Link from "next/link";
import { css } from "styled-system/css";
import type { DocList } from "@/lib/compliance-types";
import { DeleteButton } from "./DeleteButton";
import { Badge, DecisionBadge, kb, linkStyle, muted, when } from "./labels";

const th = css({ textAlign: "left", fontSize: "11px", letterSpacing: "0.12em", textTransform: "uppercase", color: "foil", fontWeight: "500", py: "8px", pr: "14px", borderBottom: "1px solid rgba(196,165,116,0.35)" });
const td = css({ py: "12px", pr: "14px", fontSize: "14px", borderBottom: "1px solid rgba(243,238,230,0.08)", verticalAlign: "middle" });

export function DocumentTable({ list, showOwner = false, empty }: { list: DocList; showOwner?: boolean; empty: string }) {
  if (list.items.length === 0) return <p className={muted}>{empty}</p>;
  return (
    <div className={css({ overflowX: "auto" })}>
      <table className={css({ width: "100%", borderCollapse: "collapse", minW: "560px" })}>
        <caption className={css({ srOnly: true })}>Lease documents</caption>
        <thead>
          <tr>
            <th scope="col" className={th}>
              Lease
            </th>
            {showOwner && (
              <th scope="col" className={th}>
                Owner
              </th>
            )}
            <th scope="col" className={th}>
              Uploaded
            </th>
            <th scope="col" className={th}>
              Latest result
            </th>
            {!showOwner && (
              <th scope="col" className={th}>
                <span className={css({ srOnly: true })}>Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {list.items.map((d) => (
            <tr key={d.id}>
              <td className={td}>
                <Link href={`/compliance/${d.id}`} className={linkStyle}>
                  {d.filename}
                </Link>
                <span className={muted}> · {kb(d.sizeBytes)}</span>
              </td>
              {showOwner && <td className={td}>{d.owner?.email}</td>}
              <td className={td}>{when(d.createdAt)}</td>
              <td className={td}>{d.latestCheck ? (
                <span className={css({ display: "inline-flex", alignItems: "center", gap: "10px" })}>
                  <DecisionBadge decision={d.latestCheck.decision} />
                  <span className={muted}>{d.latestCheck.score}/100</span>
                </span>
              ) : (
                <Badge tone="neutral">Not checked yet</Badge>
              )}</td>
              {!showOwner && (
                <td className={td}>
                  <DeleteButton id={d.id} filename={d.filename} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Previous / next links that keep the other query parameters (like the admin filter). */
export function Pager({ list, href }: { list: DocList; href: (offset: number) => string }) {
  const from = list.total === 0 ? 0 : list.offset + 1;
  const to = Math.min(list.offset + list.items.length, list.total);
  return (
    <nav aria-label="Pages" className={css({ display: "flex", alignItems: "center", gap: "14px", mt: "14px", fontSize: "13px" })}>
      <span className={muted}>
        {from}–{to} of {list.total}
      </span>
      {list.offset > 0 && (
        <Link href={href(Math.max(0, list.offset - list.limit))} className={linkStyle}>
          ← Newer
        </Link>
      )}
      {list.offset + list.limit < list.total && (
        <Link href={href(list.offset + list.limit)} className={linkStyle}>
          Older →
        </Link>
      )}
    </nav>
  );
}
