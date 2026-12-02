import type { Quota } from "./compliance-types";

/**
 * The line shown under the upload box. Plain text with no browser-dependent formatting (no local time zone), so the server and the
 * browser render exactly the same text and React can hydrate it. Returns null when no daily cap is configured.
 */
export function quotaView(q: Quota | null): { text: string; blocked: boolean } | null {
  if (!q || q.cap === null || q.remaining === null) return null;
  if (q.remaining === 0) return { text: `Daily limit reached: ${q.cap} of ${q.cap} uploads used today (shared by everyone). It resets at 00:00 UTC (5:30 am IST).`, blocked: true };
  return { text: `${Math.min(q.used, q.cap)} of ${q.cap} uploads used today (shared by everyone) \u00b7 ${q.remaining} left`, blocked: false };
}
