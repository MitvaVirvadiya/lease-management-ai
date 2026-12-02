"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { css, cx } from "styled-system/css";
import { WaxSeal } from "@/components/ui/wax-seal";

type Link_ = { href: string; label: string };
const USER_NAV: Link_[] = [{ href: "/compliance", label: "My leases" }, { href: "/account/password", label: "Password" }];
const ADMIN_NAV: Link_[] = [
  { href: "/admin/documents", label: "All leases" },
  { href: "/admin/rules", label: "Rulebook" },
  { href: "/blotter", label: "Blotter" },
  { href: "/pipeline", label: "Matters" },
  { href: "/leases", label: "Docket" },
  { href: "/alerts", label: "Dates" },
  { href: "/chat", label: "Counsel" },
];

export type ShellUser = { email: string; role: "user" | "admin" } | null;

export function AppShell({ children, user }: { children: React.ReactNode; user: ShellUser }) {
  const path = usePathname();
  const NAV = user?.role === "admin" ? [...USER_NAV, ...ADMIN_NAV] : user ? USER_NAV : [];

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.assign("/login");
  }
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  return (
    <div
      className={css({
        minH: "100dvh",
        bg: "ink",
        color: "vellum",
        backgroundImage:
          "radial-gradient(1200px 500px at 10% -10%, rgba(196,165,116,0.08), transparent), linear-gradient(180deg, #1E2430 0%, #171C26 100%)",
      })}
    >
      <header
        className={css({
          display: "flex",
          alignItems: "center",
          gap: "16px",
          px: "20px",
          py: "12px",
          borderBottom: "1px solid rgba(196,165,116,0.28)",
          position: "sticky",
          top: 0,
          zIndex: 20,
          bg: "rgba(30,36,48,0.92)",
          backdropFilter: "blur(10px)",
        })}
      >
        <Link
          href={user ? "/compliance" : "/login"}
          className={css({
            display: "flex",
            alignItems: "center",
            gap: "10px",
            color: "vellum",
            textDecoration: "none",
          })}
        >
          <WaxSeal label="N★" size={32} />
          <span>
            <span
              className={css({
                display: "block",
                fontFamily: "clause",
                fontSize: "18px",
                letterSpacing: "0.08em",
                textTransform: "uppercase",
              })}
            >
              Lease OS
            </span>
            <span
              className={css({
                display: "block",
                fontSize: "11px",
                color: "foil",
                letterSpacing: "0.14em",
                textTransform: "uppercase",
              })}
            >
              Northstar counsel
            </span>
          </span>
        </Link>

        <nav
          aria-label="Primary"
          className={css({
            display: "flex",
            gap: "4px",
            ml: "auto",
            overflowX: "auto",
            minW: 0,
          })}
        >
          {NAV.map((item) => {
            const active = path === item.href || path.startsWith(item.href + "/");
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cx(
                  css({
                    px: "12px",
                    py: "8px",
                    fontSize: "13px",
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                    textDecoration: "none",
                    color: "foil",
                    borderBottom: "2px solid transparent",
                    whiteSpace: "nowrap",
                  }),
                  active &&
                    css({
                      color: "vellum",
                      borderColor: "wax",
                    }),
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        {user && (
          <div className={css({ display: "flex", alignItems: "center", gap: "10px", flexShrink: 0 })}>
            <span className={css({ fontSize: "12px", color: "foil", display: { base: "none", md: "inline" } })}>
              {user.email}
              {user.role === "admin" ? " (admin)" : ""}
            </span>
            <button type="button" onClick={signOut} className={css({ fontSize: "12px", letterSpacing: "0.08em", textTransform: "uppercase", color: "vellum", borderWidth: "1px", borderStyle: "solid", borderColor: "rgba(196,165,116,0.45)", px: "10px", py: "6px", cursor: "pointer", _hover: { bg: "ink.soft" } })}>
              Sign out
            </button>
          </div>
        )}
      </header>

      {offline && (
        <div
          role="status"
          aria-live="polite"
          className={css({
            bg: "wax",
            color: "vellum",
            textAlign: "center",
            py: "8px",
            fontSize: "13px",
          })}
        >
          You are offline. Pages will not refresh until the connection returns.
        </div>
      )}

      <main id="main" className={css({ px: { base: "16px", md: "28px" }, py: "24px" })}>
        {children}
      </main>
    </div>
  );
}
