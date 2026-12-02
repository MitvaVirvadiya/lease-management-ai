"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { css } from "styled-system/css";
import { call } from "@/lib/client-api";
import { Button, fieldInput } from "@/components/ui/button";
import { eyebrow, linkStyle, muted, panel } from "@/components/compliance/labels";

const label = css({ display: "block", fontSize: "12px", letterSpacing: "0.08em", textTransform: "uppercase", color: "foil", mb: "6px" });

/** mode "change": signed-in user, needs the current password. mode "reset": public, the one-time token comes from the link's #fragment (never sent to a server or logged). */
export function PasswordForm({ mode }: { mode: "change" | "reset" }) {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState("");

  useEffect(() => {
    if (mode !== "reset") return;
    setToken(new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "");
    history.replaceState(null, "", window.location.pathname); // keep the secret out of the address bar and history
  }, [mode]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const f = new FormData(e.currentTarget);
    const newPassword = String(f.get("newPassword") ?? "");
    if (newPassword !== f.get("confirm")) return setError("The two new passwords do not match.");
    setBusy(true);
    const r = mode === "change" ? await call("/api/proxy/auth/change-password", { method: "POST", body: JSON.stringify({ currentPassword: f.get("currentPassword"), newPassword }) }) : await call("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ token, newPassword }) });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    if (mode === "change") await fetch("/api/auth/logout", { method: "POST" }); // every old session ended, including this one
    setDone(true);
  }

  const isChange = mode === "change";
  return (
    <div className={css({ maxW: "420px", mx: "auto", mt: { base: "4vh", md: "10vh" } })}>
      <p className={eyebrow}>Lease OS</p>
      <h1 className={css({ fontFamily: "clause", fontSize: "26px", mb: "18px" })}>{isChange ? "Change password" : "Set a new password"}</h1>
      {done ? (
        <div className={panel} role="status">
          <p>Your password was changed. Sign in again with the new password.</p>
          <p style={{ marginTop: 12 }}>
            <Link href="/login" className={linkStyle}>
              Go to sign in
            </Link>
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className={panel} noValidate>
          {!isChange && !token && (
            <p role="alert" className={css({ mb: "14px", color: "#f1a6ad", fontSize: "13px" })}>
              This page needs the reset link an administrator gave you.
            </p>
          )}
          {isChange && (
            <div className={css({ mb: "14px" })}>
              <label htmlFor="currentPassword" className={label}>
                Current password
              </label>
              <input id="currentPassword" name="currentPassword" type="password" autoComplete="current-password" required className={fieldInput} />
            </div>
          )}
          <div className={css({ mb: "14px" })}>
            <label htmlFor="newPassword" className={label}>
              New password
            </label>
            <input id="newPassword" name="newPassword" type="password" autoComplete="new-password" required minLength={10} className={fieldInput} aria-describedby="pw-hint" />
            <p id="pw-hint" className={muted} style={{ marginTop: 6 }}>
              At least 10 characters.
            </p>
          </div>
          <div className={css({ mb: "14px" })}>
            <label htmlFor="confirm" className={label}>
              Repeat new password
            </label>
            <input id="confirm" name="confirm" type="password" autoComplete="new-password" required className={fieldInput} />
          </div>
          {error && (
            <p role="alert" className={css({ mb: "14px", color: "#f1a6ad", fontSize: "13px" })}>
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy || (!isChange && !token)} className={css({ width: "100%" })}>
            {busy ? "Please wait…" : "Change password"}
          </Button>
          {isChange && (
            <p className={muted} style={{ marginTop: 12 }}>
              You will be signed out everywhere and asked to sign in again.
            </p>
          )}
        </form>
      )}
    </div>
  );
}
