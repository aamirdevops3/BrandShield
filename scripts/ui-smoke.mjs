import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.UI_BASE ?? "http://localhost:4000";
const OUT = path.resolve("screenshots");
const CHROME =
  [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((candidate) => candidate && fs.existsSync(candidate)) ?? "";

fs.mkdirSync(OUT, { recursive: true });

const errors = [];
const failures = [];
function check(name, condition, detail = "") {
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
}

async function attachDiagnostics(page, label) {
  page.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("Failed to load resource")) {
      errors.push(`${label} console: ${message.text()}`);
    }
  });
  page.on("response", (response) => {
    if (response.status() >= 500) errors.push(`${label} HTTP ${response.status()} ${response.url()}`);
    if (response.status() === 401 && !response.url().endsWith("/api/auth/me")) {
      errors.push(`${label} HTTP 401 ${response.url()}`);
    }
  });
}

async function login(context, email, password, expectedUrl = "**/dashboard", expectedText = "Detection trend") {
  const page = await context.newPage();
  await attachDiagnostics(page, email);
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.click('button[type="submit"]');
  await page.waitForURL(expectedUrl, { timeout: 20000 });
  await page.waitForSelector(`text=${expectedText}`, { timeout: 20000 });
  return page;
}

async function bodyHas(page, text) {
  const body = (await page.textContent("body")) ?? "";
  return body.includes(text);
}

const browser = await chromium.launch({ executablePath: CHROME || undefined, headless: true });
try {
  const ownerContext = await browser.newContext({ viewport: { width: 1440, height: 1050 }, deviceScaleFactor: 1 });
  const page = await login(ownerContext, "owner@asterrow.test", "DemoPass123!");
  check("dashboard loaded", await bodyHas(page, "Plan usage"));
  await page.screenshot({ path: path.join(OUT, "dashboard.png"), fullPage: true });

  await page.goto(`${BASE}/assets`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Asset library");
  await page.waitForTimeout(600);
  const loadedImages = await page.evaluate(() =>
    [...document.images].filter((image) => image.complete && image.naturalWidth > 0).length,
  );
  check("asset thumbnails render", loadedImages >= 5, `${loadedImages} images loaded`);
  await page.screenshot({ path: path.join(OUT, "assets.png"), fullPage: true });

  await page.goto(`${BASE}/scans`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Live public-page crawl");
  check("scan centre exposes live providers", !(await bodyHas(page, "Mock discovery")));
  await page.screenshot({ path: path.join(OUT, "scans.png"), fullPage: true });

  await page.goto(`${BASE}/detections`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Detection review");
  await page.waitForTimeout(400);
  await page.locator('a[href^="/detections/mat_"]').first().click();
  await page.waitForURL("**/detections/mat_**", { timeout: 15000 });
  await page.waitForSelector("text=Why this match?");
  await page.waitForTimeout(500);
  check("detection detail renders", await bodyHas(page, "Human decision"));
  await page.screenshot({ path: path.join(OUT, "detection-detail.png"), fullPage: true });

  await page.goto(`${BASE}/cases`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Case hygiene");
  await page.locator('table a[href^="/cases/cas_"]').first().click();
  await page.waitForURL("**/cases/cas_**", { timeout: 15000 });
  await page.waitForSelector("text=Detections in this case");
  await page.waitForTimeout(500);
  check("case detail renders", await bodyHas(page, "Evidence vault"));
  await page.screenshot({ path: path.join(OUT, "case-detail.png"), fullPage: true });

  await page.goto(`${BASE}/requests`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Submission states are not interchangeable");
  await page.locator('table a[href^="/requests/rqs_"]').first().click();
  await page.waitForURL("**/requests/rqs_**", { timeout: 15000 });
  await page.waitForSelector("text=Request package");
  await page.waitForTimeout(500);
  check("request detail renders", await bodyHas(page, "Approval history"));
  await page.screenshot({ path: path.join(OUT, "request-detail.png"), fullPage: true });

  await page.goto(`${BASE}/brands`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Claimant readiness checklist");
  await page.screenshot({ path: path.join(OUT, "brands.png"), fullPage: true });
  await page.locator('a[href^="/brands/brd_"]').first().click();
  await page.waitForURL("**/brands/brd_**", { timeout: 15000 });
  await page.waitForSelector("text=Claimant authorisations");
  check("brand detail renders", await bodyHas(page, "Rights documents"));
  await page.screenshot({ path: path.join(OUT, "brand-detail.png"), fullPage: true });

  await page.goto(`${BASE}/settings/members`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Team members");
  await page.screenshot({ path: path.join(OUT, "settings-members.png"), fullPage: true });
  await page.goto(`${BASE}/settings/plan`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Current subscription");
  check("plan settings render", await bodyHas(page, "sandbox"));
  await page.screenshot({ path: path.join(OUT, "settings-plan.png"), fullPage: true });

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const mobilePage = await login(mobile, "owner@asterrow.test", "DemoPass123!");
  const menuVisible = await mobilePage.locator('button[aria-label="Open navigation"]').isVisible();
  check("mobile navigation available", menuVisible);
  await mobilePage.screenshot({ path: path.join(OUT, "dashboard-mobile.png"), fullPage: true });
  await mobile.close();

  const adminContext = await browser.newContext({ viewport: { width: 1440, height: 1050 } });
  const adminPage = await login(adminContext, "admin@brandshield.test", "AdminPass123!", "**/admin", "Platform administration");
  await adminPage.goto(`${BASE}/admin`, { waitUntil: "networkidle" });
  await adminPage.waitForSelector("text=Platform administration");
  await adminPage.waitForTimeout(500);
  check("admin overview renders", await bodyHas(adminPage, "Aggregate storage"));
  await adminPage.screenshot({ path: path.join(OUT, "admin.png"), fullPage: true });
  await adminContext.close();

  await ownerContext.close();
} finally {
  await browser.close();
}

check("no browser console/page/500 errors", errors.length === 0, errors.slice(0, 5).join(" | "));
console.log(`\nScreenshots: ${OUT}`);
if (failures.length) {
  console.log("Failures:", failures);
  process.exitCode = 1;
}
