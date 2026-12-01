"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { css } from "styled-system/css";
import type { AdminRule, Severity } from "@/lib/compliance-types";
import { call, proxy } from "@/lib/client-api";
import { Button, fieldInput } from "@/components/ui/button";
import { Badge, SeverityTag, muted, panel, when } from "@/components/compliance/labels";

const label = css({ display: "block", fontSize: "12px", letterSpacing: "0.08em", textTransform: "uppercase", color: "foil", mb: "6px" });
const field = css({ mb: "14px" });

type Draft = { title: string; question: string; requirement: string; severity: Severity; failAction: string; notFoundAction: string };
const blank: Draft = { title: "", question: "", requirement: "", severity: "major", failAction: "", notFoundAction: "" };
const toDraft = (r: AdminRule): Draft => ({ title: r.title, question: r.question, requirement: r.requirement, severity: r.severity, failAction: r.failAction ?? "", notFoundAction: r.notFoundAction ?? "" });

function RuleForm({ initial, submitLabel, busy, error, onSubmit, onCancel }: { initial: Draft; submitLabel: string; busy: boolean; error: string | null; onSubmit: (d: Draft) => void; onCancel?: () => void }) {
  const [d, setD] = useState<Draft>(initial);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const id = (n: string) => `${n}-${initial.title || "new"}`.replace(/\s+/g, "-");
  const silentApproval = d.severity === "critical" && d.notFoundAction === "ignore";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(d);
      }}
      noValidate
    >
      <div className={field}>
        <label htmlFor={id("title")} className={label}>Title</label>
        <input id={id("title")} className={fieldInput} value={d.title} onChange={(e) => set("title", e.target.value)} maxLength={200} required />
      </div>
      <div className={field}>
        <label htmlFor={id("question")} className={label}>What should we look for in the lease? (a question)</label>
        <textarea id={id("question")} className={fieldInput} rows={2} value={d.question} onChange={(e) => set("question", e.target.value)} maxLength={500} required />
      </div>
      <div className={field}>
        <label htmlFor={id("req")} className={label}>What must the lease say for this rule to be met?</label>
        <textarea id={id("req")} className={fieldInput} rows={3} value={d.requirement} onChange={(e) => set("requirement", e.target.value)} maxLength={1000} required />
      </div>
      <div className={css({ display: "grid", gridTemplateColumns: { base: "1fr", md: "1fr 1fr 1fr" }, gap: "14px" })}>
        <div className={field}>
          <label htmlFor={id("sev")} className={label}>Severity</label>
          <select id={id("sev")} className={fieldInput} value={d.severity} onChange={(e) => set("severity", e.target.value as Severity)}>
            <option value="critical">Critical</option>
            <option value="major">Major</option>
            <option value="minor">Minor</option>
          </select>
        </div>
        <div className={field}>
          <label htmlFor={id("fail")} className={label}>If the rule is broken</label>
          <select id={id("fail")} className={fieldInput} value={d.failAction} onChange={(e) => set("failAction", e.target.value)}>
            <option value="">Default for the severity</option>
            <option value="reject">Reject the lease</option>
            <option value="review">Send to a person</option>
          </select>
        </div>
        <div className={field}>
          <label htmlFor={id("nf")} className={label}>If the lease never mentions it</label>
          <select id={id("nf")} className={fieldInput} value={d.notFoundAction} onChange={(e) => set("notFoundAction", e.target.value)}>
            <option value="">Default for the severity</option>
            <option value="review">Send to a person</option>
            <option value="ignore">Ignore it</option>
          </select>
        </div>
      </div>
      {silentApproval && (
        <p role="alert" className={css({ mb: "14px", color: "foil", fontSize: "13px" })}>
          Warning: with this setting a lease that never mentions this critical clause passes without anyone looking at it.
        </p>
      )}
      {error && (
        <p role="alert" className={css({ mb: "14px", color: "#f1a6ad", fontSize: "13px" })}>
          {error}
        </p>
      )}
      <div className={css({ display: "flex", gap: "10px" })}>
        <Button type="submit" disabled={busy || !d.title.trim() || !d.question.trim() || !d.requirement.trim()}>
          {busy ? "Saving…" : submitLabel}
        </Button>
        {onCancel && (
          <Button tone="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

export function RulebookEditor({ rules }: { rules: AdminRule[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string | null>>({});

  async function send(key: string, path: string, method: "POST" | "PATCH", body: object, done: () => void) {
    setBusy(key);
    setErrors((e) => ({ ...e, [key]: null }));
    const r = await call(proxy(path), { method, body: JSON.stringify(body) });
    setBusy(null);
    if (!r.ok) return setErrors((e) => ({ ...e, [key]: r.message }));
    done();
    router.refresh();
  }

  const payload = (d: Draft) => ({ title: d.title, question: d.question, requirement: d.requirement, severity: d.severity, failAction: d.failAction || null, notFoundAction: d.notFoundAction || null });
  const activeCount = rules.filter((r) => r.active).length;

  return (
    <div className={css({ display: "grid", gap: "16px" })}>
      <p className={muted}>
        {activeCount} active of {rules.length}. At least one active critical rule must remain, and at most 20 rules can be active (every rule is one AI call per check). Rules are switched off, never deleted, so old results stay explainable.
      </p>

      <ul className={css({ display: "grid", gap: "10px" })}>
        {rules.map((r) => (
          <li key={r.id} className={panel} style={{ padding: 14, opacity: r.active ? 1 : 0.7 }}>
            <div className={css({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px" })}>
              <span className={css({ fontFamily: "mono", fontSize: "12px", color: "foil" })}>{r.id}</span>
              <strong className={css({ fontSize: "15px" })}>{r.title}</strong>
              <SeverityTag severity={r.severity} />
              {!r.active && <Badge tone="neutral">Switched off</Badge>}
              {r.failAction && <Badge tone="neutral">If broken: {r.failAction}</Badge>}
              {r.notFoundAction && <Badge tone={r.severity === "critical" && r.notFoundAction === "ignore" ? "review" : "neutral"}>If not mentioned: {r.notFoundAction}</Badge>}
              <span className={css({ ml: "auto", display: "flex", gap: "8px" })}>
                <Button size="sm" tone="foil" onClick={() => setEditing(editing === r.id ? null : r.id)} aria-expanded={editing === r.id}>
                  {editing === r.id ? "Close" : "Edit"}
                </Button>
                <Button size="sm" tone="ghost" disabled={busy === r.id} onClick={() => void send(r.id, `admin/rules/${r.id}`, "PATCH", { active: !r.active }, () => undefined)}>
                  {r.active ? "Switch off" : "Switch on"}
                </Button>
              </span>
            </div>
            <p className={muted} style={{ marginTop: 6 }}>{r.requirement}</p>
            <p className={muted} style={{ marginTop: 4 }}>Changed {when(r.updatedAt)}</p>
            {errors[r.id] && editing !== r.id && (
              <p role="alert" className={css({ mt: "8px", color: "#f1a6ad", fontSize: "13px" })}>
                {errors[r.id]}
              </p>
            )}
            {editing === r.id && (
              <div className={css({ mt: "14px", pt: "14px", borderTop: "1px solid rgba(196,165,116,0.25)" })}>
                <RuleForm initial={toDraft(r)} submitLabel="Save changes" busy={busy === r.id} error={errors[r.id] ?? null} onCancel={() => setEditing(null)} onSubmit={(d) => void send(r.id, `admin/rules/${r.id}`, "PATCH", payload(d), () => setEditing(null))} />
              </div>
            )}
          </li>
        ))}
      </ul>

      {adding ? (
        <div className={panel}>
          <h2 className={css({ fontFamily: "clause", fontSize: "20px", mb: "14px" })}>Add a rule</h2>
          <RuleForm initial={blank} submitLabel="Add the rule" busy={busy === "new"} error={errors.new ?? null} onCancel={() => setAdding(false)} onSubmit={(d) => void send("new", "admin/rules", "POST", payload(d), () => setAdding(false))} />
        </div>
      ) : (
        <div>
          <Button onClick={() => setAdding(true)}>Add a rule</Button>
        </div>
      )}
    </div>
  );
}
