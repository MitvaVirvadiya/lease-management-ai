"use client";

import Link from "next/link";
import { useState } from "react";
import { css } from "styled-system/css";
import { call } from "@/lib/client-api";
import { Button, fieldInput } from "@/components/ui/button";
import { WaxSeal } from "@/components/ui/wax-seal";
import { eyebrow, linkStyle, muted, panel } from "@/components/compliance/labels";

const label = css({ display: "block", fontSize: "12px", letterSpacing: "0.08em", textTransform: "uppercase", color: "foil", mb: "6px" });

// only same-site paths: "/compliance" yes, "//evil.example" or "https://evil.example" no
const safeNext = (n: string | null) => (n && n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/compliance");

export function AuthForm({ mode, next, expired }: { mode: "login" | "register"; next: string | null; expired?: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isLogin = mode === "login";

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const f = new FormData(e.currentTarget);
    const body = isLogin ? { email: f.get("email"), password: f.get("password") } : { email: f.get("email"), password: f.get("password"), inviteCode: f.get("inviteCode") || undefined };
    const r = await call(`/api/auth/${mode}`, { method: "POST", body: JSON.stringify(body) });
    if (!r.ok) {
      setError(r.message);
      setBusy(false);
      return;
    }
    window.location.assign(safeNext(next)); // full page load, so the header shows the new user
  }

  return (
    <div className={css({ maxW: "420px", mx: "auto", mt: { base: "4vh", md: "10vh" } })}>
      <div className={css({ display: "flex", alignItems: "center", gap: "12px", mb: "22px" })}>
        <WaxSeal label="N★" size={44} />
        <div>
          <p className={eyebrow} style={{ marginBottom: 0 }}>
            Lease OS
          </p>
          <h1 className={css({ fontFamily: "clause", fontSize: "26px" })}>{isLogin ? "Sign in" : "Create an account"}</h1>
        </div>
      </div>

      <form onSubmit={submit} className={panel} noValidate>
        {expired && !error && (
          <p role="status" className={css({ mb: "14px", color: "foil", fontSize: "13px" })}>
            Your session ended. Please sign in again.
          </p>
        )}
        <div className={css({ mb: "14px" })}>
          <label htmlFor="email" className={label}>
            Email
          </label>
          <input id="email" name="email" type="email" autoComplete="email" required className={fieldInput} />
        </div>
        <div className={css({ mb: "14px" })}>
          <label htmlFor="password" className={label}>
            Password
          </label>
          <input id="password" name="password" type="password" autoComplete={isLogin ? "current-password" : "new-password"} required minLength={isLogin ? undefined : 10} className={fieldInput} aria-describedby={isLogin ? undefined : "pw-hint"} />
          {!isLogin && (
            <p id="pw-hint" className={muted} style={{ marginTop: 6 }}>
              At least 10 characters.
            </p>
          )}
        </div>
        {!isLogin && (
          <div className={css({ mb: "14px" })}>
            <label htmlFor="inviteCode" className={label}>
              Invite code
            </label>
            <input id="inviteCode" name="inviteCode" type="text" autoComplete="off" className={fieldInput} />
          </div>
        )}

        {error && (
          <p role="alert" className={css({ mb: "14px", color: "#f1a6ad", fontSize: "13px" })}>
            {error}
          </p>
        )}

        <Button type="submit" disabled={busy} className={css({ width: "100%" })}>
          {busy ? "Please wait…" : isLogin ? "Sign in" : "Create account"}
        </Button>

        {!isLogin && (
          <p className={muted} style={{ marginTop: 14 }}>
            Administrators of this service can see the leases you upload.
          </p>
        )}
      </form>

      <p className={muted} style={{ marginTop: 16, textAlign: "center" }}>
        {isLogin ? (
          <>
            No account? <Link href="/register" className={linkStyle}>Create one</Link>
          </>
        ) : (
          <>
            Already registered? <Link href="/login" className={linkStyle}>Sign in</Link>
          </>
        )}
      </p>
    </div>
  );
}
