import { readFile, mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { request, chromium } from "@playwright/test";

const baseUrl = "https://app.inforyse.com";
const envText = await readFile(new URL("../.env.rush-test.local", import.meta.url), "utf8");
for (const line of envText.split(/\r?\n/)) {
  const match = line.match(/^\s*(RUSH_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (match) process.env[match[1]] = match[2].replace(/^(\"|')(.*)\1$/, "$2");
}
const credentials = {
  adminEmail: process.env.RUSH_ADMIN_EMAIL,
  adminPassword: process.env.RUSH_ADMIN_PASSWORD,
  kitchenEmail: process.env.RUSH_KITCHEN_EMAIL,
  kitchenPassword: process.env.RUSH_KITCHEN_PASSWORD,
};
if (!Object.values(credentials).every(Boolean)) throw new Error("Set the four RUSH_* account values in .env.rush-test.local.");

const marker = `QA${Date.now().toString(36).toUpperCase()}`;
const report = { baseUrl, marker, startedAt: new Date().toISOString(), checks: [] };
async function login(email, password, label) {
  const ctx = await request.newContext({ baseURL: baseUrl, extraHTTPHeaders: { "Content-Type": "application/json" } });
  const response = await ctx.post("/api/auth/login", { data: { email, password } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok() || !body.success) throw new Error(`${label} login failed: HTTP ${response.status()} (${body.error ?? "no success response"})`);
  return { ctx, user: body.user };
}
async function jsonRequest(ctx, method, path, data, label) {
  const started = performance.now();
  const response = await ctx[method](path, data === undefined ? undefined : { data });
  const elapsedMs = Math.round(performance.now() - started);
  const body = await response.json().catch(() => ({}));
  if (!response.ok()) throw new Error(`${label}: HTTP ${response.status()} ${body.error ?? "request failed"}`);
  return { body, response, elapsedMs };
}

let admin;
let kitchen;
let table = null;
let order = null;
try {
  admin = await login(credentials.adminEmail, credentials.adminPassword, "Admin");
  kitchen = await login(credentials.kitchenEmail, credentials.kitchenPassword, "Kitchen");
  if (admin.user.restaurantId !== kitchen.user.restaurantId || kitchen.user.role !== "KITCHEN") throw new Error("Test accounts must be the same restaurant's admin and KOT user.");
  const restaurant = (await jsonRequest(admin.ctx, "get", "/api/admin/me", undefined, "Load restaurant")).body.restaurant;
  const menu = (await jsonRequest(admin.ctx, "get", "/api/admin/menu-items?page=1&limit=100", undefined, "Load menu")).body;
  const item = (menu.items ?? []).find((candidate) => candidate.isAvailable && !candidate.deletedAt);
  if (!restaurant?.slug || !item) throw new Error("Need a restaurant slug and one available menu item.");

  const createdTable = await jsonRequest(admin.ctx, "post", "/api/admin/tables/bulk", {
    count: 1, section: `QA-${marker}`, labelPrefix: "QAR", startIndex: Date.now() % 900_000 + 1, capacity: 2,
  }, "Create QA table");
  table = createdTable.body.tables?.[0];
  if (!table) throw new Error("QA table was not returned by the server.");
  const createdOrder = await jsonRequest(admin.ctx, "post", "/api/public/orders", {
    slug: restaurant.slug,
    qrToken: table.qrToken,
    idempotencyKey: randomUUID(),
    customerName: `${marker} BILL CHECK`,
    notes: `Automated single-order bill check ${marker}`,
    orderType: "DINE_IN",
    paymentMethod: "PAY_AT_RESTAURANT",
    items: [{ menuItemId: item.id, quantity: 1 }],
  }, "Place test order");
  order = createdOrder.body.order;
  if (!order?.id) throw new Error("Order was not returned by the server.");
  report.orderNumber = order.orderNumber;
  report.item = { name: item.name, unitPriceCents: item.priceCents };
  report.checks.push({ name: "place one order", ok: true, durationMs: createdOrder.elapsedMs });

  for (const status of ["ACCEPTED", "PREPARING", "READY"]) {
    const updated = await jsonRequest(kitchen.ctx, "post", `/api/kitchen/orders/${order.id}/status`, { status }, `KOT ${status}`);
    report.checks.push({ name: `KOT ${status}`, ok: updated.body.order?.status === status, durationMs: updated.elapsedMs });
  }
  const completed = await jsonRequest(admin.ctx, "post", `/api/admin/orders/${order.id}/status`, { status: "COMPLETED" }, "Complete order");
  report.checks.push({ name: "admin completes order", ok: completed.body.order?.status === "COMPLETED", durationMs: completed.elapsedMs });

  const running = await jsonRequest(admin.ctx, "get", `/api/admin/table-bill/${table.id}`, undefined, "Read table bill amounts");
  const session = running.body.session;
  if (!session || session.orders.length !== 1) throw new Error("Table bill did not include exactly the completed test order.");
  const generated = await jsonRequest(admin.ctx, "post", `/api/admin/table-bill/${table.id}/generate`, { tableSessionId: session.id }, "Generate table bill");
  const bill = generated.body.bill;
  const expectedAmounts = {
    subtotalCents: session.subtotalCents,
    discountCents: session.discountCents,
    taxCents: session.taxCents,
    packingCents: session.packingCents,
    totalCents: session.totalCents,
  };
  const actualAmounts = Object.fromEntries(Object.keys(expectedAmounts).map((key) => [key, bill?.[key]]));
  for (const [key, value] of Object.entries(expectedAmounts)) {
    if (actualAmounts[key] !== value) throw new Error(`Bill mismatch for ${key}: table preview ${value}, generated bill ${actualAmounts[key]}.`);
  }
  if (bill?.paymentStatus !== "PENDING" || bill?.tableSessionId !== session.id) throw new Error("Generated bill was not pending or linked to the active table session.");
  const billItems = JSON.parse(bill.itemsJson);
  const billItemsSubtotal = billItems.reduce((sum, line) => sum + line.subtotal, 0);
  if (billItemsSubtotal !== bill.subtotalCents) throw new Error("Bill item lines do not sum to the bill subtotal.");
  if (bill.totalCents !== bill.subtotalCents - bill.discountCents + bill.taxCents + bill.packingCents) throw new Error("Bill total does not equal subtotal minus discount plus tax and optional charges.");
  report.checks.push({ name: "bill amount reconciliation", ok: true, expectedAmounts, actualAmounts, durationMs: generated.elapsedMs });

  const retry = await jsonRequest(admin.ctx, "post", `/api/admin/table-bill/${table.id}/generate`, { tableSessionId: session.id }, "Retry bill generation");
  if (retry.body.bill?.id !== bill.id) throw new Error("Retry created a second bill instead of returning the same open bill.");
  report.checks.push({ name: "bill retry is idempotent", ok: true, durationMs: retry.elapsedMs });

  const legacyPdfPath = `/bill/${bill.shareToken}/pdf`;
  const legacyPdfResponse = await admin.ctx.get(legacyPdfPath, { maxRedirects: 0 });
  if (legacyPdfResponse.status() !== 302 || !legacyPdfResponse.headers().location?.includes(`/bill/${bill.shareToken}`)) throw new Error(`Printable bill redirect failed: HTTP ${legacyPdfResponse.status()}.`);
  const browser = await chromium.launch({ headless: true, executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" });
  try {
    const page = await browser.newPage();
    const pageResponse = await page.goto(`${baseUrl}/bill/${bill.shareToken}`, { waitUntil: "networkidle", timeout: 20_000 });
    const printableText = await page.locator("body").innerText();
    if (!pageResponse?.ok() || !printableText.includes(String(bill.billNumber))) throw new Error("Printable bill page did not load the generated bill.");
    const pdfPath = fileURLToPath(new URL(`../test-results/single-order-bill-${marker}.pdf`, import.meta.url));
    await page.pdf({ path: pdfPath, format: "A4", printBackground: true });
    const { stat } = await import("node:fs/promises");
    const pdf = await stat(pdfPath);
    if (pdf.size < 1000) throw new Error("Printable bill PDF is unexpectedly small.");
    report.checks.push({ name: "bill print/download", ok: true, bytes: pdf.size });
  } finally {
    await browser.close();
  }
  report.bill = { number: bill.billNumber, paymentStatus: bill.paymentStatus, ...actualAmounts };
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
} finally {
  report.finishedAt = new Date().toISOString();
  const outputDir = new URL("../test-results/", import.meta.url);
  await mkdir(outputDir, { recursive: true });
  await writeFile(new URL(`single-order-bill-${marker}.json`, outputDir), JSON.stringify(report, null, 2));
  await admin?.ctx.dispose();
  await kitchen?.ctx.dispose();
}

console.log(JSON.stringify(report, null, 2));
if (report.error) process.exitCode = 1;
