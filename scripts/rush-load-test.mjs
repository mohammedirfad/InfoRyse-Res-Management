import { readFile } from "node:fs/promises";
import { mkdir, writeFile } from "node:fs/promises";
import { request, chromium } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const BASE_URL = "https://app.inforyse.com";
const ENV_FILE = new URL("../.env.rush-test.local", import.meta.url);
const envText = await readFile(ENV_FILE, "utf8");
for (const line of envText.split(/\r?\n/)) {
  const match = line.match(/^\s*(RUSH_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (match) process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, "$2");
}

const adminEmail = process.env.RUSH_ADMIN_EMAIL;
const adminPassword = process.env.RUSH_ADMIN_PASSWORD;
const kitchenEmail = process.env.RUSH_KITCHEN_EMAIL;
const kitchenPassword = process.env.RUSH_KITCHEN_PASSWORD;
if (![adminEmail, adminPassword, kitchenEmail, kitchenPassword].every(Boolean)) {
  throw new Error("Set the four RUSH_* account values in the ignored .env.rush-test.local file.");
}

const stats = { baseUrl: BASE_URL, startedAt: new Date().toISOString(), runs: [], failures: [] };
const summary = (label, durations, failures = []) => {
  const sorted = [...durations].sort((a, b) => a - b);
  const pct = (p) => sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)]) : null;
  return { label, total: durations.length + failures.length, ok: durations.length, failed: failures.length,
    minMs: sorted[0] ?? null, medianMs: pct(0.5), p95Ms: pct(0.95), maxMs: sorted.at(-1) ?? null,
    failureStatuses: failures.reduce((out, f) => ({ ...out, [String(f.status)]: (out[String(f.status)] ?? 0) + 1 }), {}) };
};

async function login(email, password, label) {
  const ctx = await request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { "Content-Type": "application/json" } });
  const start = performance.now();
  const response = await ctx.post("/api/auth/login", { data: { email, password } });
  const ms = Math.round(performance.now() - start);
  const body = await response.json().catch(() => ({}));
  if (!response.ok() || !body.success) throw new Error(`${label} login failed: HTTP ${response.status()} (${body.error ?? "no success response"})`);
  return { ctx, user: body.user, loginMs: ms };
}

async function checked(ctx, method, path, data, label) {
  const start = performance.now();
  const response = await ctx[method](path, data === undefined ? undefined : { data });
  const ms = Math.round(performance.now() - start);
  const body = await response.json().catch(() => ({}));
  if (!response.ok()) throw new Error(`${label}: HTTP ${response.status()} ${body.error ?? "request failed"}`);
  return { body, ms, response };
}

const admin = await login(adminEmail, adminPassword, "Admin");
const kitchen = await login(kitchenEmail, kitchenPassword, "Kitchen");
if (admin.user.restaurantId !== kitchen.user.restaurantId) throw new Error("Admin and KOT accounts are not in the same restaurant.");
if (kitchen.user.role !== "KITCHEN") throw new Error("KOT account does not have the KITCHEN role.");
stats.loginMs = { admin: admin.loginMs, kitchen: kitchen.loginMs };

const me = (await checked(admin.ctx, "get", "/api/admin/me", undefined, "Load restaurant profile")).body;
const restaurant = me.restaurant;
if (!restaurant?.slug) throw new Error("Admin restaurant profile did not include a public slug.");
const menus = (await checked(admin.ctx, "get", "/api/admin/menu-items?page=1&limit=100", undefined, "Load menu items")).body;
const item = (menus.items ?? []).find((candidate) => candidate.isAvailable && !candidate.deletedAt);
if (!item) throw new Error("No available menu item found for the rush test.");

const runId = Date.now().toString(36).toUpperCase();
const startIndex = (Date.now() % 1_000_000) + 1;
const tableStart = performance.now();
const tableResponse = await admin.ctx.post("/api/admin/tables/bulk", {
  data: { count: 100, section: `QA-${runId}`, labelPrefix: "QAR", startIndex, capacity: 4 },
});
const tableMs = Math.round(performance.now() - tableStart);
const tableBody = await tableResponse.json().catch(() => ({}));
if (!tableResponse.ok() || tableBody.tables?.length !== 100) {
  throw new Error(`Could not create 100 QA tables: HTTP ${tableResponse.status()} (${tableBody.error ?? "unexpected table count"})`);
}
const tables = tableBody.tables;
stats.tableCreation = { count: tables.length, durationMs: tableMs, section: `QA-${runId}` };

const orderResults = await Promise.all(tables.map(async (table, index) => {
  const start = performance.now();
  try {
    const response = await admin.ctx.post("/api/public/orders", { data: {
      slug: restaurant.slug,
      qrToken: table.qrToken,
      idempotencyKey: randomUUID(),
      customerName: `QARUSH-${runId}-${String(index + 1).padStart(3, "0")}`,
      notes: `Automated rush test ${runId}; test record`,
      orderType: "DINE_IN",
      paymentMethod: "PAY_AT_RESTAURANT",
      items: [{ menuItemId: item.id, quantity: 1 }],
    } });
    const ms = Math.round(performance.now() - start);
    const body = await response.json().catch(() => ({}));
    if (!response.ok() || !body.order?.id) return { ok: false, ms, status: response.status(), message: body.error ?? "order was not returned" };
    return { ok: true, ms, serverTiming: response.headers()["server-timing"] ?? null, order: body.order, table };
  } catch (error) { return { ok: false, ms: Math.round(performance.now() - start), status: "network", message: String(error) }; }
}));
const created = orderResults.filter((result) => result.ok);
const orderFailures = orderResults.filter((result) => !result.ok);
stats.rushOrders = summary("100 simultaneous guest order submissions", created.map((result) => result.ms), orderFailures);
stats.rushOrders.serverTiming = created.map((result) => result.serverTiming).filter(Boolean);
stats.testMarker = runId;
stats.menuItem = { name: item.name, id: item.id };

for (const status of ["ACCEPTED", "PREPARING", "READY"]) {
  const changed = await Promise.all(created.map(async ({ order }) => {
    const start = performance.now();
    try {
      const response = await kitchen.ctx.post(`/api/kitchen/orders/${order.id}/status`, { data: { status } });
      const ms = Math.round(performance.now() - start);
      const body = await response.json().catch(() => ({}));
      return response.ok() ? { ok: true, ms } : { ok: false, ms, status: response.status(), message: body.error ?? "status update failed" };
    } catch (error) { return { ok: false, ms: Math.round(performance.now() - start), status: "network", message: String(error) }; }
  }));
  const ok = changed.filter((result) => result.ok);
  const failed = changed.filter((result) => !result.ok);
  const wave = summary(`KOT status ${status}`, ok.map((result) => result.ms), failed);
  stats.runs.push(wave);
  if (failed.length) break;
}

const adminList = await checked(admin.ctx, "get", `/api/admin/orders?page=1&limit=100&status=ready&search=QARUSH-${runId}`, undefined, "Verify ready orders in admin");
const visibleAdminOrders = adminList.body.orders ?? [];
stats.adminVerification = { matchingReadyOrders: visibleAdminOrders.length, expected: created.length };
const kitchenList = await checked(kitchen.ctx, "get", `/api/kitchen/orders?q=QARUSH-${runId}`, undefined, "Verify orders on KOT");
stats.kotVerification = { matchingOrdersOnFirstPage: (kitchenList.body.orders ?? []).length, pageSize: kitchenList.body.pageSize, hasMore: kitchenList.body.hasMore };

const trackingChecks = await Promise.all(created.slice(0, 5).map(async ({ order, table }) => {
  const response = await admin.ctx.get(`/api/public/order-status?slug=${encodeURIComponent(restaurant.slug)}&qrToken=${encodeURIComponent(table.qrToken)}&orderNumber=${order.orderNumber}`);
  const body = await response.json().catch(() => ({}));
  return { status: response.status(), orderStatus: body.order?.status ?? body.status ?? null };
}));
stats.guestTrackingSample = trackingChecks;

const browser = await chromium.launch({ headless: true, executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" });
try {
  const adminBrowser = await browser.newContext({ storageState: await admin.ctx.storageState() });
  const adminPage = await adminBrowser.newPage();
  const pageErrors = [];
  adminPage.on("pageerror", (error) => pageErrors.push(error.message));
  await adminPage.goto(`${BASE_URL}/admin/orders`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await adminPage.waitForTimeout(1500);
  const adminText = await adminPage.locator("body").innerText();
  stats.adminUi = { url: adminPage.url(), loaded: adminPage.url().endsWith("/admin/orders"), testOrdersVisible: adminText.includes(`QARUSH-${runId}`), pageErrors };
  await mkdir(new URL("../test-results/", import.meta.url), { recursive: true });
  await adminPage.pdf({ path: fileURLToPath(new URL(`../test-results/rush-admin-${runId}.pdf`, import.meta.url)), format: "A4", printBackground: true });
  stats.adminPrintPdfCreated = true;
  await adminPage.goto(`${BASE_URL}/admin/qr-menu`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await adminPage.locator("a[download]").first().waitFor({ state: "visible", timeout: 15_000 });
  const qrDownloadPromise = adminPage.waitForEvent("download", { timeout: 15_000 });
  await adminPage.locator("a[download]").first().click();
  const qrDownload = await qrDownloadPromise;
  const qrDownloadPath = fileURLToPath(new URL(`../test-results/${qrDownload.suggestedFilename()}`, import.meta.url));
  await qrDownload.saveAs(qrDownloadPath);
  stats.qrDownload = { fileName: qrDownload.suggestedFilename(), saved: true };
  await adminBrowser.close();

  const kitchenBrowser = await browser.newContext({ storageState: await kitchen.ctx.storageState() });
  const kitchenPage = await kitchenBrowser.newPage();
  const kotErrors = [];
  kitchenPage.on("pageerror", (error) => kotErrors.push(error.message));
  await kitchenPage.goto(`${BASE_URL}/kitchen`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await kitchenPage.waitForTimeout(1500);
  const kotText = await kitchenPage.locator("body").innerText();
  stats.kotUi = { url: kitchenPage.url(), loaded: kitchenPage.url().includes("/kitchen"), testOrdersVisible: kotText.includes(`QARUSH-${runId}`), pageErrors: kotErrors };
  await kitchenPage.pdf({ path: fileURLToPath(new URL(`../test-results/rush-kot-${runId}.pdf`, import.meta.url)), format: "A4", printBackground: true });
  stats.kotPrintPdfCreated = true;
  await kitchenBrowser.close();

  const guestContext = await browser.newContext();
  const guestPage = await guestContext.newPage();
  const guestErrors = [];
  guestPage.on("pageerror", (error) => guestErrors.push(error.message));
  await guestPage.goto(`${BASE_URL}/r/${encodeURIComponent(restaurant.slug)}/${encodeURIComponent(tables[0].qrToken)}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await guestPage.waitForTimeout(1500);
  const guestText = await guestPage.locator("body").innerText();
  stats.guestUi = { loaded: guestText.length > 0, itemVisible: guestText.toLowerCase().includes(String(item.name).toLowerCase()), pageErrors: guestErrors };
  await guestContext.close();
} finally { await browser.close(); }

stats.finishedAt = new Date().toISOString();
stats.orderFailureDetails = orderFailures.map((failure) => ({ status: failure.status, message: failure.message }));
stats.runFailures = stats.runs.flatMap((run) => run.failures ? [run] : []);
const reportPath = new URL(`../test-results/rush-test-${runId}.json`, import.meta.url);
await mkdir(new URL("../test-results/", import.meta.url), { recursive: true });
await writeFile(reportPath, JSON.stringify(stats, null, 2));
console.log(JSON.stringify(stats, null, 2));
await admin.ctx.dispose();
await kitchen.ctx.dispose();
