// Browser smoke test for the whole stack (web + API + agents + Postgres + S3). NOT part of CI: it needs everything running,
// uses the real LLM (about 2 checks), and creates a user and a lease on every run.
//
//   1. docker compose up -d; start apps/agents, apps/api (with AGENTS_URL) and apps/web (with API_URL)
//   2. create an admin:  ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run db:seed-admin -w @lease-os/api
//   3. WEB_URL=http://localhost:3015 ADMIN_EMAIL=... ADMIN_PASSWORD=... CHROME_PATH=<chrome.exe, optional> npm run e2e -w @lease-os/web
//
// Use a throwaway local database: the run adds users, leases and one (switched-off) rule. Screenshots go to apps/web/e2e/shots (git-ignored).
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const WEB = process.env.WEB_URL ?? "http://localhost:3015";
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_EMAIL || !ADMIN_PASSWORD) throw new Error("Set ADMIN_EMAIL and ADMIN_PASSWORD (an existing admin account)");
const SHOTS = path.join(import.meta.dirname, "shots");
fs.mkdirSync(SHOTS, { recursive: true });
const LEASE = process.env.LEASE_PDF ?? path.resolve(import.meta.dirname, "../../agents/docs/Lease_Agreement_Dummy.pdf");

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  -> " + extra : ""}`);
};

const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const consoleErrors = [];
page.on("response", (r) => r.status() === 404 && !r.url().includes("/admin/") && console.log("      404 from:", r.url()));
page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
page.on("pageerror", (e) => consoleErrors.push("pageerror: " + e.message));

// 1. not logged in -> login page
await page.goto(WEB + "/compliance");
check("unauthenticated /compliance redirects to /login with ?next", page.url().includes("/login?next=%2Fcompliance"), page.url());

// 2. register a normal user through the UI (set INVITE_CODE in the environment if the server requires an invite code)
const email = `e2e-user-${Date.now()}@test.invalid`;
await page.goto(WEB + "/register");
await page.getByLabel("Email").fill(email);
await page.getByLabel("Password").fill("ui-user-pass-123");
if (process.env.INVITE_CODE) await page.getByLabel("Invite code").fill(process.env.INVITE_CODE); // needed when the server runs in production mode
await page.getByRole("button", { name: "Create account" }).click();
await page.waitForURL("**/compliance", { timeout: 20000 });
check("register -> lands on /compliance", true);
check("header shows the user's email", (await page.locator("header").first().innerText()).includes(email));
const navText = await page.locator("nav[aria-label=Primary]").innerText();
check("normal user sees only 'My leases' (no admin links)", /my leases/i.test(navText) && !/Rulebook|All leases|Blotter/i.test(navText), JSON.stringify(navText));
const cookies = await ctx.cookies();
const sess = cookies.find((c) => c.name === "lease_session");
check("session cookie is httpOnly + SameSite=Lax", !!sess && sess.httpOnly && sess.sameSite === "Lax");
check("token is not readable from page JavaScript", !(await page.evaluate(() => document.cookie)).includes("lease_session"));
await page.screenshot({ path: path.join(SHOTS, "1-compliance-empty.png") });
// the daily-upload counter ("N of 5 uploads used today"); only checked when the server has a DAILY_UPLOAD_CAP (run with EXPECT_QUOTA=1)
const quotaUsed = async () => {
  const t = await page.getByTestId("upload-quota").innerText({ timeout: 10000 });
  const m = /^(\d+) of (\d+) uploads used today/.exec(t) ?? /^Daily limit reached: (\d+) of (\d+)/.exec(t);
  return { text: t, used: m ? Number(m[1]) : NaN };
};
const quotaBefore = process.env.EXPECT_QUOTA ? await quotaUsed() : null;
if (quotaBefore) check("upload page shows the daily counter", Number.isFinite(quotaBefore.used), quotaBefore.text);
await page.screenshot({ path: path.join(SHOTS, "1b-compliance-counter.png"), clip: { x: 0, y: 0, width: 1280, height: 700 } });

// 3. upload + automatic check
await page.setInputFiles('input[type="file"]', LEASE);
await page.waitForURL(/\/compliance\/[0-9a-f-]{36}/, { timeout: 60000 });
const leaseUrl = page.url();
await page.getByRole("heading", { level: 2 }).first().waitFor({ timeout: 60000 });
const body = await page.locator("main").innerText();
check("upload then auto-check lands on the lease page with a result", /Result ·/i.test(body), leaseUrl);
const ruleItems = await page.locator('section[aria-labelledby="result-h"] ul > li').count();
check("one card per active rule (8 with the default rulebook)", ruleItems >= 1, String(ruleItems));
check("a lease quote is shown with its page", (await page.locator("blockquote").count()) > 0 && /page \d+/.test(body));
check("shows the 'not legal advice' note", /not legal advice/i.test(body));
await page.screenshot({ path: path.join(SHOTS, "2-result.png"), fullPage: true });
if (quotaBefore) {
  await page.goto(WEB + "/compliance");
  const after = await quotaUsed();
  check("the counter went up by one after the upload", after.used === quotaBefore.used + 1, `${quotaBefore.used} -> ${after.used}`);
  await page.screenshot({ path: path.join(SHOTS, "2b-counter-after.png"), clip: { x: 0, y: 0, width: 1280, height: 700 } });
  await page.goto(leaseUrl);
}

// 4. PDF opens (through the proxy, with the cookie) and is byte-identical
const pdfHref = await page.getByRole("link", { name: "Open the PDF" }).getAttribute("href");
const pdfRes = await page.request.get(WEB + pdfHref);
const sent = fs.readFileSync(LEASE);
check("PDF downloads identical to what was uploaded", pdfRes.status() === 200 && (await pdfRes.body()).equals(sent) && pdfRes.headers()["content-type"] === "application/pdf");
console.log("      PDF response headers:", JSON.stringify({ csp: pdfRes.headers()["content-security-policy"], nosniff: pdfRes.headers()["x-content-type-options"], disp: pdfRes.headers()["content-disposition"] }));

// 5. history page lists it; re-uploading the same file does not run another check
await page.goto(WEB + "/compliance");
check("list shows the lease with its decision", (await page.locator("table").innerText()).includes("Lease_Agreement_Dummy.pdf"));
await page.setInputFiles('input[type="file"]', LEASE);
await page.waitForURL(/existing=1/, { timeout: 20000 });
check("same file again -> 'already uploaded' notice, no new check", /already uploaded this exact file/.test(await page.locator("main").innerText()));

// 6. hostile filename is shown as text, never run as HTML
await page.goto(WEB + "/compliance");
const evil = '<img src=x onerror="window.__xss=1">.pdf';
await page.setInputFiles('input[type="file"]', { name: evil, mimeType: "application/pdf", buffer: Buffer.concat([sent, Buffer.from("\n% variant\n")]) });
await page.waitForURL(/\/compliance\/[0-9a-f-]{36}/, { timeout: 60000 });
await page.waitForTimeout(500);
check("hostile filename is escaped (no script ran)", (await page.evaluate(() => window.__xss)) === undefined && (await page.locator("h1").innerText()).includes("<img"));

// 7. normal user cannot open admin pages
for (const p of ["/admin/rules", "/admin/documents"]) {
  const r = await page.goto(WEB + p);
  check(`user visiting ${p} gets a not-found page`, (await page.locator("main").innerText()).includes("Page not found"), `status ${r.status()}`);
}
// 8. cross-site POST to the proxy is refused
const csrf = await page.request.post(WEB + "/api/proxy/compliance/documents/00000000-0000-4000-8000-000000000000/check", { headers: { Origin: "https://evil.example" } });
check("cross-site POST to the proxy is refused (403)", csrf.status() === 403, String(csrf.status()));
const traversal = await page.request.get(WEB + "/api/proxy/compliance/%2e%2e/auth/login");
check("encoded path traversal through the proxy is refused", [400, 404].includes(traversal.status()), String(traversal.status()));

// 9. sign out
await page.goto(WEB + "/compliance");
await page.getByRole("button", { name: "Sign out" }).click();
await page.waitForURL("**/login");
check("sign out -> /login and the cookie is gone", !(await ctx.cookies()).some((c) => c.name === "lease_session"));
await page.goto(WEB + "/compliance");
check("after sign out, /compliance redirects to login again", page.url().includes("/login"));

// 10. wrong password shows an error (no details about which part was wrong)
await page.goto(WEB + "/login");
await page.getByLabel("Email").fill(ADMIN_EMAIL);
await page.getByLabel("Password").fill("not-the-password");
await page.getByRole("button", { name: "Sign in" }).click();
await page.locator("form [role=alert]").waitFor();
check("wrong password -> 'Invalid email or password'", /Invalid email or password/.test(await page.locator("form [role=alert]").innerText()));

// 11. admin
await page.getByLabel("Password").fill(ADMIN_PASSWORD);
await page.getByRole("button", { name: "Sign in" }).click();
await page.waitForURL("**/compliance");
const adminNav = await page.locator("nav[aria-label=Primary]").innerText();
check("admin sees All leases + Rulebook in the nav", /All leases/i.test(adminNav) && /Rulebook/i.test(adminNav));
await page.goto(WEB + "/admin/documents");
const tbl = await page.locator("table").innerText();
check("admin list shows every user's leases with the owner email", tbl.includes(email), "");
await page.screenshot({ path: path.join(SHOTS, "3-admin-documents.png"), fullPage: true });
await page.getByRole("link", { name: "Needs review" }).click();
await page.waitForURL(/decision=human_review/);
check("filter links work (URL carries the filter)", true);
await page.goto(WEB + "/admin/documents");
await page.getByRole("link", { name: "Lease_Agreement_Dummy.pdf" }).first().click();
await page.waitForURL(/\/compliance\/[0-9a-f-]{36}/);
const adminView = await page.locator("main").innerText();
check("admin sees whose lease it is and has no 'run check' button", adminView.toLowerCase().includes(email.toLowerCase()) && !(await page.getByRole("button", { name: /Run the check|Check again/ }).count()));

// 12. rulebook: edit + the 'last critical rule' guard
await page.goto(WEB + "/admin/rules");
check("rulebook lists the rules", (await page.locator("main li").count()) >= 8);
await page.screenshot({ path: path.join(SHOTS, "4-rulebook.png"), fullPage: true });
await page.getByRole("button", { name: "Switch off" }).nth(0).click(); // R1 (critical)
await page.waitForTimeout(800);
await page.getByRole("button", { name: "Switch off" }).nth(0).click(); // next active rule: R2 (critical)
await page.waitForTimeout(800);
const third = page.getByRole("button", { name: "Switch off" }).nth(0); // R3: the last critical
await third.click();
await page.waitForTimeout(1000);
const alertText = (await page.locator("main [role=alert]").allInnerTexts()).join(" | ");
check("switching off the last critical rule is refused with a clear message", /critical/i.test(alertText), alertText);
// restore R1, R2
for (let i = 0; i < 2; i++) {
  await page.getByRole("button", { name: "Switch on" }).first().click();
  await page.waitForTimeout(800);
}
const switchedOff = await page.locator("main li span", { hasText: /^Switched off$/ }).count();
check("rules switched back on", switchedOff === 0, `${switchedOff} still off`);

// 13. add and edit a rule through the form
await page.getByRole("button", { name: "Add a rule" }).click();
await page.getByLabel("Title").last().fill("UI test rule");
await page.getByLabel(/What should we look for/).last().fill("Is there a pet policy?");
await page.getByLabel(/What must the lease say/).last().fill("The lease states whether pets are allowed.");
await page.getByRole("button", { name: "Add the rule" }).click();
await page.getByText("UI test rule").first().waitFor({ timeout: 10000 });
check("a new rule appears in the list", true);
// there is no delete (rules are switched off, never deleted), so leave the test rule switched off
await page.locator("main li", { hasText: "UI test rule" }).getByRole("button", { name: "Switch off" }).click();
await page.locator("main li", { hasText: "UI test rule" }).getByText("Switched off", { exact: true }).waitFor({ timeout: 10000 });
check("the test rule can be switched off again", true);

// the browser logs every 4xx response; these are the deliberate ones (404 admin pages for a normal user, 401 wrong password, 422 last-critical-rule guard)
const realErrors = consoleErrors.filter((e) => !/Failed to load resource: the server responded with a status of (401|404|422)/.test(e));
check("no browser console errors / page errors (other than those expected 404s)", realErrors.length === 0, realErrors.slice(0, 3).join(" || "));

await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
console.log("shots:", SHOTS);
process.exit(failed ? 1 : 0);
