"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { css } from "styled-system/css";
import { call, proxy } from "@/lib/client-api";
import { Button } from "@/components/ui/button";
import { muted } from "./labels";

/** Run (or re-run) the check on a document you own. Re-running uses today's rulebook and keeps the older results in the history. */
export function CheckPanel({ id, hasChecks, failedBefore }: { id: string; hasChecks: boolean; failedBefore: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(failedBefore ? "The check did not finish. The lease is saved; you can run it again." : null);

  async function run() {
    setBusy(true);
    setError(null);
    const r = await call(proxy(`compliance/documents/${id}/check`), { method: "POST" });
    setBusy(false);
    if (!r.ok) return setError(r.status === 503 ? `${r.message}${r.retryAfter ? ` (try again in about ${r.retryAfter} seconds)` : ""}` : r.message);
    router.replace(`/compliance/${id}`); // drop ?retry=1 and show the newest result
    router.refresh();
  }

  return (
    <div className={css({ display: "flex", flexDirection: "column", gap: "8px", alignItems: "flex-start" })}>
      <Button onClick={run} disabled={busy} tone={hasChecks ? "foil" : "wax"}>
        {busy ? "Checking… (5 to 20 seconds)" : hasChecks ? "Check again with today's rules" : "Run the check"}
      </Button>
      <div aria-live="polite" role="status">
        {error && (
          <p role="alert" className={css({ color: "#f1a6ad", fontSize: "13px" })}>
            {error}
          </p>
        )}
        {busy && <p className={muted}>Please keep this page open.</p>}
      </div>
    </div>
  );
}
