"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { css } from "styled-system/css";
import { Button } from "@/components/ui/button";
import { confirmDeleteText, deleteDocument } from "@/lib/delete-document";

/** Delete one of MY leases (the API refuses anyone else's). Asks first; on failure the lease stays and the message says so. */
export function DeleteButton({ id, filename, redirectTo }: { id: string; filename: string; redirectTo?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (!window.confirm(confirmDeleteText(filename))) return;
    setBusy(true);
    setError(null);
    const msg = await deleteDocument(id);
    setBusy(false);
    if (msg) return setError(msg);
    if (redirectTo) router.push(redirectTo);
    router.refresh();
  }

  return (
    <span className={css({ display: "inline-flex", flexDirection: "column", gap: "6px", alignItems: "flex-start" })}>
      <Button onClick={run} disabled={busy} tone="foil" aria-label={`Delete ${filename}`}>
        {busy ? "Deleting…" : "Delete"}
      </Button>
      <span aria-live="polite" role="status">
        {error && (
          <span role="alert" className={css({ color: "#f1a6ad", fontSize: "13px" })}>
            {error}
          </span>
        )}
      </span>
    </span>
  );
}
