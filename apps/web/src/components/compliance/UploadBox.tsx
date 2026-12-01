"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { css } from "styled-system/css";
import { call, proxy } from "@/lib/client-api";
import { Button } from "@/components/ui/button";
import { kb, muted } from "./labels";

const MAX_BYTES = 10 * 1024 * 1024; // same limit as the API; the API is the one that really enforces it

type Phase = "idle" | "uploading" | "checking";

/** One action for the user: pick a PDF, and it is uploaded and checked straight away. */
export function UploadBox() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const busy = phase !== "idle";

  async function start(file: File | undefined) {
    if (!file || busy) return;
    setError(null);
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) return setError("Please choose a PDF file.");
    if (file.size > MAX_BYTES) return setError(`That file is ${kb(file.size)}. The limit is 10 MB.`);

    setPhase("uploading");
    const form = new FormData();
    form.append("file", file);
    const up = await call<{ id: string }>(proxy("compliance/documents"), { method: "POST", body: form });
    if (!up.ok) {
      setError(up.message);
      return setPhase("idle");
    }
    if (up.status === 200) return router.push(`/compliance/${up.data.id}?existing=1`); // this exact file was uploaded before: do not pay for a second check

    setPhase("checking");
    const check = await call(proxy(`compliance/documents/${up.data.id}/check`), { method: "POST" });
    router.push(`/compliance/${up.data.id}${check.ok ? "" : "?retry=1"}`); // the lease is saved either way; the page offers to run the check again
  }

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void start(e.dataTransfer.files[0]);
        }}
        className={css({ borderWidth: "2px", borderStyle: "dashed", borderColor: over ? "foil" : "rgba(196,165,116,0.45)", bg: over ? "rgba(196,165,116,0.08)" : "rgba(21,26,36,0.6)", p: { base: "22px", md: "34px" }, textAlign: "center" })}
      >
        <p className={css({ fontFamily: "clause", fontSize: "22px", mb: "6px" })}>{busy ? (phase === "uploading" ? "Reading your lease…" : "Checking it against the rules…") : "Check a lease"}</p>
        <p className={muted} style={{ marginBottom: 16 }}>
          {busy ? (phase === "checking" ? "This usually takes 5 to 20 seconds." : "Uploading.") : "Choose a PDF (up to 10 MB), or drop it here. It is checked as soon as it is uploaded."}
        </p>
        <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => void start(e.target.files?.[0])} aria-label="Lease PDF" />
        <Button onClick={() => input.current?.click()} disabled={busy}>
          {busy ? "Working…" : "Choose PDF"}
        </Button>
      </div>
      <div aria-live="polite" role="status">
        {error && (
          <p role="alert" className={css({ mt: "12px", color: "#f1a6ad", fontSize: "13px" })}>
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
