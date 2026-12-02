// Which API paths the browser may reach through /api/proxy. This is a convenience filter, not the security boundary:
// the API still checks the token and the role on every call. It keeps the proxy from becoming "send anything anywhere".
const ALLOWED = [/^auth\/me$/, /^auth\/change-password$/, /^compliance(\/|$)/, /^admin(\/|$)/, /^rules$/, /^api(\/|$)/, /^health$/];

export function isAllowedProxyPath(segments: string[]): boolean {
  if (segments.length === 0) return false;
  // reject path tricks before matching: "..", ".", empty parts, backslashes, encoded slashes,
  // and encoded dots ("%2e%2e" or ".%2e"), which the URL parser used by fetch would turn into ".."
  const dots = /^(\.|%2e){1,2}$/i;
  if (segments.some((s) => s === "" || dots.test(s) || /[\\/]/.test(s) || /%2f|%5c/i.test(s))) return false;
  return ALLOWED.some((re) => re.test(segments.join("/")));
}
