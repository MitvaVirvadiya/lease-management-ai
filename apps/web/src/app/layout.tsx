import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, Source_Serif_4 } from "next/font/google";
import { AppShell } from "@/components/shell/AppShell";
import { currentUser } from "@/lib/server-api";
import "./globals.css";

const serif = Source_Serif_4({
  subsets: ["latin"],
  variable: "--font-serif",
  display: "swap",
  weight: ["400", "500", "600", "700"],
});

const sans = IBM_Plex_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
  weight: ["400", "500", "600"],
});

const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
  weight: ["400", "500"],
});

export const metadata: Metadata = {
  title: "Lease OS",
  description: "Check a lease against a rulebook and see exactly which lines decide the result.",
};

export const viewport = {
  themeColor: "#1E2430",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const session = await currentUser(); // display only: who to show in the header and which links
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable} ${mono.variable}`}>
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <AppShell user={session ? { email: session.email, role: session.role } : null}>{children}</AppShell>
      </body>
    </html>
  );
}
