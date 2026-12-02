// Browser check for the M6 features (delete my document, change password, admin-issued reset, login rate limit).
// Needs the stack running like ui-smoke.mjs. Env: WEB_URL, API_URL, ADMIN_EMAIL, ADMIN_PASSWORD, INVITE_CODE, CHROME_PATH (optional), LEASE_PDF (optional).
import { chromium } from "playwright-core";
import path from "node:path";
const WEB = process.env.WEB_URL ?? "http://localhost:3015", API = process.env.API_URL ?? "http://localhost:4005";
const LEASE = process.env.LEASE_PDF ?? path.resolve(import.meta.dirname, "../../agents/docs/Lease_Agreement_Dummy.pdf");
const results = [];
const check = (n, ok, x = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  -> " + x : ""}`); };
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const page = await (await browser.newContext()).newPage();
const email = `m6-${Date.now()}@example.com`, pw1 = "first-password-123", pw2 = "second-password-456", pw3 = "third-password-789";
const signIn = async (e, p) => { await page.goto(WEB + "/login"); await page.fill("#email", e); await page.fill("#password", p); await page.getByRole("button", { name: "Sign in" }).click(); };

await page.goto(WEB + "/register"); await page.fill("#email", email); await page.fill("#password", pw1); await page.fill("#inviteCode", process.env.INVITE_CODE ?? "");
await page.getByRole("button", { name: "Create account" }).click(); await page.waitForURL("**/compliance", { timeout: 20000 });

// delete my document
await page.setInputFiles('input[type="file"]', LEASE);
await page.getByRole("heading", { level: 2 }).first().waitFor({ timeout: 120000 });
await page.waitForURL(/\/compliance\/[0-9a-f-]{36}/, { timeout: 20000 });
const leaseUrl = page.url();
page.once("dialog", (d) => d.accept());
await page.getByRole("button", { name: /^Delete/ }).click();
await page.waitForURL("**/compliance", { timeout: 20000 });
check("delete from the result page returns to the list", true);
check("deleted lease is gone from the list", (await page.getByRole("link", { name: "Lease_Agreement_Dummy.pdf" }).count()) === 0);
const gone = await page.goto(leaseUrl);
const goneText = (await page.locator("body").innerText()).toLowerCase();
check("deleted lease page shows not-found (and no lease content)", (goneText.includes("not found") || gone.status() === 404) && !goneText.includes("lease_agreement_dummy"), `http ${gone.status()}`);

// change password
await page.goto(WEB + "/account/password");
await page.fill("#currentPassword", pw1); await page.fill("#newPassword", pw2); await page.fill("#confirm", pw2);
await page.getByRole("button", { name: /password/i }).last().click();
await page.getByText("Your password was changed").waitFor({ timeout: 15000 });
check("change password shows success", true);
await page.goto(WEB + "/compliance");
check("old session is logged out after the change", page.url().includes("/login"), page.url());
await signIn(email, pw1);
await page.getByText(/Invalid email or password/i).waitFor({ timeout: 10000 }).catch(() => {});
check("old password no longer works", (await page.getByText(/Invalid email or password/i).count()) > 0, (await page.locator("form").innerText()).replace(/\n+/g, " | ").slice(0, 140));
await signIn(email, pw2); await page.waitForURL("**/compliance", { timeout: 15000 });
check("new password works", true);

// admin-issued reset
const j = (r) => r.json();
const adm = await j(await fetch(API + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }) }));
const me = await j(await fetch(API + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: pw2 }) }));
if (!me.user) { console.log("DEBUG api login:", JSON.stringify(me), "admin:", JSON.stringify(adm).slice(0,120)); process.exit(1); }
const issued = await j(await fetch(`${API}/admin/users/${me.user.id}/reset-token`, { method: "POST", headers: { Authorization: `Bearer ${adm.token}` } }));
await page.goto(`${WEB}/reset-password#token=${issued.token}`);
await page.fill("#newPassword", pw3); await page.fill("#confirm", pw3);
await page.getByRole("button", { name: /password/i }).last().click();
await page.getByText("Your password was changed").waitFor({ timeout: 15000 });
check("admin-issued reset link sets a new password", true);
check("token removed from the address bar", !page.url().includes("token="), page.url());
await page.goto(WEB + "/login"); // leave the page first: a hash-only change would not reload it
await page.goto(`${WEB}/reset-password#token=${issued.token}`);
await page.fill("#newPassword", "another-password-000"); await page.fill("#confirm", "another-password-000");
await page.getByRole("button", { name: /password/i }).last().click();
await page.waitForTimeout(1500);
check("the same link cannot be used twice", (await page.getByText("Your password was changed").count()) === 0);

// rate limit
let limited = false;
for (let i = 0; i < 7 && !limited; i++) { await signIn(email, "wrong-password-xyz"); await page.waitForTimeout(800); limited = (await page.getByText(/too many attempts/i).count()) > 0; }
check("repeated wrong logins show a 'too many attempts' message", limited);
await browser.close();
const bad = results.filter((r) => !r).length;
console.log(`${results.length - bad}/${results.length} checks passed`); process.exit(bad ? 1 : 0);
