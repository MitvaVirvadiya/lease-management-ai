import { describe, expect, it } from "vitest";
import { clientIpHeader } from "../session";

const h = (v: string | null) => ({ get: (n: string) => (n === "x-forwarded-for" ? v : null) });

describe("clientIpHeader: pass the visitor's address on to the API (rate limit is per address)", () => {
  it("forwards the address Caddy added (the last entry)", () => expect(clientIpHeader(h("203.0.113.9"))).toEqual({ "X-Forwarded-For": "203.0.113.9" }));
  it("ignores what the client wrote earlier in the header (spoofing)", () => expect(clientIpHeader(h("1.2.3.4, 5.6.7.8, 203.0.113.9"))).toEqual({ "X-Forwarded-For": "203.0.113.9" }));
  it("sends nothing when there is no header (local dev)", () => expect(clientIpHeader(h(null))).toEqual({}));
});
