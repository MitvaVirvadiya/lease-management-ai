import { css, cx } from "styled-system/css";
import type { Decision, RuleStatus, Severity } from "@/lib/compliance-types";

// Plain-language names. A status is never shown by colour alone: every badge also has a symbol and words.
export const DECISION: Record<Decision, { label: string; symbol: string; tone: string }> = {
  // "No issues found", not "meets all rules": a minor rule the lease never mentions does not block approval, so some rules can be "not mentioned"
  approved: { label: "No issues found", symbol: "✓", tone: "approved" },
  human_review: { label: "Needs a person to review", symbol: "!", tone: "review" },
  rejected: { label: "A critical rule is broken", symbol: "✕", tone: "rejected" },
};

export const RULE_STATUS: Record<RuleStatus, { label: string; symbol: string; tone: string }> = {
  compliant: { label: "Meets the rule", symbol: "✓", tone: "approved" },
  non_compliant: { label: "Breaks the rule", symbol: "✕", tone: "rejected" },
  not_found: { label: "Not mentioned in the lease", symbol: "?", tone: "review" },
  unverified: { label: "Could not verify, a person should look", symbol: "!", tone: "review" },
  error: { label: "Could not be checked", symbol: "!", tone: "review" },
};

const tones: Record<string, string> = {
  approved: css({ bg: "obligation", color: "vellum", borderColor: "obligation.mist" }),
  review: css({ bg: "transparent", color: "foil", borderColor: "foil" }),
  rejected: css({ bg: "wax", color: "vellum", borderColor: "wax.deep" }),
  neutral: css({ bg: "transparent", color: "vellum.dim", borderColor: "rgba(243,238,230,0.25)" }),
};

const chip = css({ display: "inline-flex", alignItems: "center", gap: "6px", px: "10px", py: "3px", fontSize: "12px", borderWidth: "1px", borderStyle: "solid", whiteSpace: "nowrap" });

export function Badge({ tone, symbol, children }: { tone: string; symbol?: string; children: React.ReactNode }) {
  return (
    <span className={cx(chip, tones[tone] ?? tones.neutral)}>
      {symbol && <span aria-hidden="true">{symbol}</span>}
      {children}
    </span>
  );
}

export const DecisionBadge = ({ decision }: { decision: Decision }) => (
  <Badge tone={DECISION[decision].tone} symbol={DECISION[decision].symbol}>
    {DECISION[decision].label}
  </Badge>
);

export const StatusBadge = ({ status }: { status: RuleStatus }) => (
  <Badge tone={RULE_STATUS[status]?.tone ?? "neutral"} symbol={RULE_STATUS[status]?.symbol}>
    {RULE_STATUS[status]?.label ?? status}
  </Badge>
);

export const SeverityTag = ({ severity }: { severity: Severity }) => <Badge tone="neutral">{severity}</Badge>;

// A fixed timeZone on purpose: without it the server (UTC in a container) and the browser print different text, React cannot hydrate and throws error #418.
export const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
export const kb = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

export const eyebrow = css({ fontSize: "11px", letterSpacing: "0.18em", textTransform: "uppercase", color: "foil", mb: "8px" });
export const pageTitle = css({ fontFamily: "clause", fontSize: { base: "28px", md: "38px" }, lineHeight: "1.15", mb: "18px", textWrap: "balance" });
export const panel = css({ borderWidth: "1px", borderStyle: "solid", borderColor: "rgba(196,165,116,0.28)", bg: "rgba(21,26,36,0.6)", p: { base: "16px", md: "22px" } });
export const muted = css({ color: "rgba(243,238,230,0.68)", fontSize: "13px" });
export const linkStyle = css({ color: "foil", textDecoration: "underline", textUnderlineOffset: "3px", _hover: { color: "vellum" } });
