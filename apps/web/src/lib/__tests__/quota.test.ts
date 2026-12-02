import { describe, expect, it } from "vitest";
import { quotaView } from "../quota";

const q = (cap: number | null, used: number) => ({ cap, used, remaining: cap === null ? null : Math.max(0, cap - used), resetsAt: "2026-12-03T00:00:00.000Z" });

describe("quotaView (the 'N of 5 used' line)", () => {
  it("shows used, cap and what is left", () => {
    expect(quotaView(q(5, 3))).toEqual({ text: "3 of 5 uploads used today (shared by everyone) \u00b7 2 left", blocked: false });
    expect(quotaView(q(5, 0))?.text).toMatch(/^0 of 5 .* 5 left$/);
    expect(quotaView(q(5, 4))?.text).toMatch(/1 left$/);
  });
  it("blocks the upload when nothing is left, and says when it resets", () => {
    const v = quotaView(q(5, 5))!;
    expect(v.blocked).toBe(true);
    expect(v.text).toMatch(/Daily limit reached: 5 of 5/);
    expect(v.text).toMatch(/00:00 UTC/);
  });
  it("never shows more used than the cap, even if the cap was lowered below what is used", () => {
    expect(quotaView(q(2, 3))).toMatchObject({ blocked: true });
  });
  it("shows nothing when there is no cap or the quota could not be loaded", () => {
    expect(quotaView(q(null, 7))).toBeNull();
    expect(quotaView(null)).toBeNull();
  });
});
