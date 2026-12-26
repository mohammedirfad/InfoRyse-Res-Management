import { readFile, mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { request, chromium } from "@playwright/test";

const baseUrl = "https://app.inforyse.com";
const envText = await readFile(new URL("../.env.rush-test.local", import.meta.url), "utf8");
for (const line of envText.split(/\r?\n/)) {
  const match = line.match(/^\s*(RUSH2?_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (match) process.env[match[1]] = match[2].replace(/^(\"|')(.*)\1$/, "$2");
}

const groups = [
  { label: "restaurantA", prefix: "RUSH", markerSuffix: "A" },
  { label: "restaurantB", prefix: "RUSH2", markerSuffix: "B" },
].map((group) => ({
  ...group,
  adminEmail: process.env[`${group.prefix}_ADMIN_EMAIL`],
  adminPassword: process.env[`${group.prefix}_ADMIN_PASSWORD`],
  kitchenEmail: process.env[`${group.prefix}_KITCHEN_EMAIL`],
  kitchenPassword: process.env[`${group.prefix}_KITCHEN_PASSWORD`],
}));
if (groups.some((group) => ![group.adminEmail, group.adminPassword, group.kitchenEmail, group.kitchenPassword].every(Boolean))) {
  throw new Error("Both admin and KOT accounts must be configured under RUSH_* and RUSH2_* in .env.rush-test.local.");
}

const runId = Date.now().toString(36).toUpperCase();
for (const group of groups) group.marker = `M${runId}${group.markerSuffix}`;
const report = { baseUrl, startedAt: new Date().toISOString(), runId, groups: {}, phases: [], failures: [] };
const shortFailure = (error) => error instanceof Error ? error.message : String(error);
function summarize(label, records) {
  const ok = records.filter((record) => record.ok);
  const failed = records.filter((record) => !record.ok);
  const times = ok.map((record) => record.durationMs).sort((a, b) => a - b);
  const pct = (p) => times.length ? times[Math.min(times.length - 1, Math.ceil(times.length * p) - 1)] : null;
  return {
    label,
    total: records.length,
    ok: ok.length,
    failed: failed.length,
    minMs: times[0] ?? null,
    medianMs: pct(0.5),
    p95Ms: pct(0.95),
    maxMs: times.at(-1) ?? null,
    failureStatuses: failed.reduce((result, failure) => ({ ...result, [String(failure.status)]: (result[String(failure.status)] ?? 0) + 1 }), {}),
    failureDetails: failed.slice(0, 20).map(({ label: entryLabel, status, message }) => ({ label: entryLabel, status, message })),
  };
}
async function login(email, password, label) {
  const ctx = await request.newContext({ baseURL: baseUrl, extraHTTPHeaders: { "Content-Type": "application/json" } });
  const started = performance.now();
  const response = await ctx.post("/api/auth/login", { data: { email, password } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok() || !body.success) throw new Error(`${label} login failed: HTTP ${response.status()} ${body.error ?? "no success response"}`);
  return { ctx, user: body.user, durationMs: Math.round(performance.now() - started) };
}
async function jsonRequest(ctx, method, path, data, label) {
  const started = performance.now();
  const response = await ctx[method](path, data === undefined ? undefined : { data });
  const durationMs = Math.round(performance.now() - started);
  const body = await response.json().catch(() => ({}));
  return response.ok()
    ? { ok: true, body, response, durationMs }
    : { ok: false, body, response, durationMs, status: response.status(), message: body.error ?? "request failed", label };
}

try {
  for (const group of groups) {
    const [admin, kitchen] = await Promise.all([
      login(group.adminEmail, group.adminPassword, `${group.label} admin`),
      login(group.kitchenEmail, group.kitchenPassword, `${group.label} KOT`),
    ]);
    group.admin = admin;
    group.kitchen = kitchen;
    if (admin.user.restaurantId !== kitchen.user.restaurantId || kitchen.user.role !== "KITCHEN") throw new Error(`${group.label}: admin and KOT accounts do not belong to the same restaurant.`);
    group.restaurantId = admin.user.restaurantId;
    const profileResult = await jsonRequest(admin.ctx, "get", "/api/admin/me", undefined, `${group.label} profile`);
    const menuResult = await jsonRequest(admin.ctx, "get", "/api/admin/menu-items?page=1&limit=100", undefined, `${group.label} menu`);
    if (!profileResult.ok || !menuResult.ok) throw new Error(`${group.label}: could not load restaurant profile/menu.`);
    group.restaurant = profileResult.body.restaurant;
    group.item = (menuResult.body.items ?? []).find((item) => item.isAvailable && !item.deletedAt);
    if (!group.restaurant?.slug || !group.item) throw new Error(`${group.label}: missing restaurant slug or available menu item.`);
    report.groups[group.label] = {
      restaurantName: group.restaurant.name,
      slug: group.restaurant.slug,
      marker: group.marker,
      loginMs: { admin: admin.durationMs, kitchen: kitchen.durationMs },
      item: { name: group.item.name, unitPriceCents: group.item.priceCents },
    };
  }
  if (groups[0].restaurantId === groups[1].restaurantId) throw new Error("The two account pairs resolve to the same restaurant; refusing a cross-restaurant test.");

  const tableSets = await Promise.all(groups.map(async (group) => {
    const result = await jsonRequest(group.admin.ctx, "post", "/api/admin/tables/bulk", {
      count: 100, section: `QA-${group.marker}`, labelPrefix: "QAR", startIndex: Date.now() % 900_000 + 1, capacity: 4,
    }, `${group.label} create 100 tables`);
    if (!result.ok || result.body.tables?.length !== 100) throw new Error(`${group.label}: could not create 100 QA tables (${result.status ?? 0} ${result.message ?? "unexpected table count"}).`);
    group.tables = result.body.tables;
    report.groups[group.label].tableCreationMs = result.durationMs;
    return group.tables;
  }));
  report.tableCount = tableSets.reduce((total, tables) => total + tables.length, 0);

  const entries = groups.flatMap((group) => group.tables.map((table, index) => ({ group, table, index })));
  const createdOrders = await Promise.all(entries.map(async (entry) => {
    const result = await jsonRequest(entry.group.admin.ctx, "post", "/api/public/orders", {
      slug: entry.group.restaurant.slug,
      qrToken: entry.table.qrToken,
      idempotencyKey: randomUUID(),
      customerName: `QARUSH-${entry.group.marker}-${String(entry.index + 1).padStart(3, "0")}`,
      notes: `Automated two-restaurant rush test ${runId}`,
      orderType: "DINE_IN",
      paymentMethod: "PAY_AT_RESTAURANT",
      items: [{ menuItemId: entry.group.item.id, quantity: 1 }],
    }, `${entry.group.label} order ${entry.index + 1}`);
    if (!result.ok || !result.body.order?.id) return { ...entry, ok: false, status: result.status, message: result.message ?? "order not returned", durationMs: result.durationMs };
    return { ...entry, ok: true, order: result.body.order, durationMs: result.durationMs };
  }));
  report.phases.push(summarize("200 simultaneous orders (100 per restaurant)", createdOrders));
  const created = createdOrders.filter((entry) => entry.ok);

  let active = created;
  for (const [phase, role, status] of [
    ["Admin accepts orders", "admin", "ACCEPTED"],
    ["KOT marks preparing", "kitchen", "PREPARING"],
    ["KOT marks ready", "kitchen", "READY"],
    ["Admin completes orders", "admin", "COMPLETED"],
  ]) {
    const transitioned = await Promise.all(active.map(async (entry) => {
      const ctx = entry.group[role].ctx;
      const path = role === "admin" ? `/api/admin/orders/${entry.order.id}/status` : `/api/kitchen/orders/${entry.order.id}/status`;
      const result = await jsonRequest(ctx, "post", path, { status }, `${entry.group.label} order ${entry.order.orderNumber} ${status}`);
      const reportedStatus = result.body.order?.status;
      return result.ok && reportedStatus === status
        ? { ...entry, ok: true, durationMs: result.durationMs }
        : { ...entry, ok: false, status: result.status ?? 200, message: result.message ?? `Expected status ${status}, got ${reportedStatus ?? "no order status"}`, durationMs: result.durationMs };
    }));
    report.phases.push(summarize(phase, transitioned));
    active = transitioned.filter((entry) => entry.ok);
  }
  const completedOrders = active;

  const billResults = await Promise.all(groups.map(async (group) => {
    const sample = completedOrders.find((entry) => entry.group === group);
    if (!sample) return { ok: false, label: `${group.label} bill flow`, status: "skipped", message: "No order completed successfully for this restaurant." };
    const notificationSince = new Date(Date.now() - 2_000).toISOString();
    const requested = await jsonRequest(group.admin.ctx, "post", "/api/public/assistance", {
      slug: group.restaurant.slug,
      qrToken: sample.table.qrToken,
      tableLabel: sample.table.label,
      deviceId: randomUUID(),
      requests: ["pay_bill"],
    }, `${group.label} guest bill request`);
    if (!requested.ok || !requested.body.ok || !requested.body.tableSessionId) return { ok: false, label: `${group.label} bill request`, status: requested.status, message: requested.message ?? "request did not include a table session" };
    const notification = await jsonRequest(group.admin.ctx, "get", `/api/admin/notifications?since=${encodeURIComponent(notificationSince)}`, undefined, `${group.label} pending bill notification`);
    const adminReceivedRequest = notification.ok && (notification.body.serviceRequests ?? []).some((entry) => entry.tableId === sample.table.id && entry.requests?.includes("pay_bill"));
    if (!adminReceivedRequest) return { ok: false, label: `${group.label} bill notification`, status: notification.status ?? 500, message: notification.message ?? "admin notification list did not contain the requested table bill" };
    const tableBill = await jsonRequest(group.admin.ctx, "get", `/api/admin/table-bill/${sample.table.id}`, undefined, `${group.label} table bill preview`);
    if (!tableBill.ok || !tableBill.body.session) return { ok: false, label: `${group.label} bill preview`, status: tableBill.status, message: tableBill.message ?? "no open table bill returned" };
    const session = tableBill.body.session;
    if (session.id !== requested.body.tableSessionId) return { ok: false, label: `${group.label} bill session`, status: 409, message: "Bill request and table preview resolved to different sessions." };
    const generated = await jsonRequest(group.admin.ctx, "post", `/api/admin/table-bill/${sample.table.id}/generate`, { tableSessionId: session.id }, `${group.label} generate bill`);
    if (!generated.ok || !generated.body.bill) return { ok: false, label: `${group.label} generate bill`, status: generated.status, message: generated.message ?? "bill not returned" };
    const bill = generated.body.bill;
    const amountKeys = ["subtotalCents", "discountCents", "taxCents", "packingCents", "totalCents"];
    const mismatch = amountKeys.find((key) => bill[key] !== session[key]);
    if (mismatch) return { ok: false, label: `${group.label} bill amounts`, status: 500, message: `${mismatch}: preview ${session[mismatch]} vs generated ${bill[mismatch]}` };
    const itemsSubtotal = JSON.parse(bill.itemsJson).reduce((sum, item) => sum + item.subtotal, 0);
    if (itemsSubtotal !== bill.subtotalCents || bill.totalCents !== bill.subtotalCents - bill.discountCents + bill.taxCents + bill.packingCents) {
      return { ok: false, label: `${group.label} bill arithmetic`, status: 500, message: "Bill line items or total did not reconcile." };
    }
    const retry = await jsonRequest(group.admin.ctx, "post", `/api/admin/table-bill/${sample.table.id}/generate`, { tableSessionId: session.id }, `${group.label} retry bill`);
    if (!retry.ok || retry.body.bill?.id !== bill.id) return { ok: false, label: `${group.label} bill retry`, status: retry.status, message: retry.message ?? "retry did not reuse the existing bill" };
    const legacyPdf = await group.admin.ctx.get(`/bill/${bill.shareToken}/pdf`, { maxRedirects: 0 });
    const billPage = await group.admin.ctx.get(`/bill/${bill.shareToken}`);
    const billHtml = await billPage.text();
    if (legacyPdf.status() !== 302 || !billPage.ok() || !billHtml.includes(String(bill.billNumber))) return { ok: false, label: `${group.label} printable bill`, status: billPage.status(), message: "printable bill page or PDF redirect did not load" };
    const browser = await chromium.launch({ headless: true, executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" });
    let pdfBytes = 0;
    try {
      const page = await browser.newPage();
      const pageResponse = await page.goto(`${baseUrl}/bill/${bill.shareToken}`, { waitUntil: "networkidle", timeout: 20_000 });
      if (!pageResponse?.ok()) return { ok: false, label: `${group.label} printable bill`, status: pageResponse?.status() ?? 500, message: "browser could not open bill page" };
      const pdf = await page.pdf({ format: "A4", printBackground: true });
      pdfBytes = pdf.length;
      if (pdfBytes < 1000) return { ok: false, label: `${group.label} printable bill`, status: 500, message: "print-to-PDF output was unexpectedly small" };
    } finally {
      await browser.close();
    }
    return {
      ok: true,
      label: `${group.label} bill request + generation`,
      status: requested.status,
      durationMs: requested.durationMs + tableBill.durationMs + generated.durationMs + retry.durationMs,
      adminReceivedBillRequest: adminReceivedRequest,
      printableBillBytes: pdfBytes,
      bill: { number: bill.billNumber, paymentStatus: bill.paymentStatus, subtotalCents: bill.subtotalCents, discountCents: bill.discountCents, taxCents: bill.taxCents, packingCents: bill.packingCents, totalCents: bill.totalCents },
    };
  }));
  report.phases.push(summarize("Guest bill request and admin bill generation (one per restaurant)", billResults));
  report.finishedAt = new Date().toISOString();
} catch (error) {
  report.error = shortFailure(error);
  report.finishedAt = new Date().toISOString();
} finally {
  for (const group of groups) {
    await group.admin?.ctx.dispose().catch(() => {});
    await group.kitchen?.ctx.dispose().catch(() => {});
  }
  const outputDir = new URL("../test-results/", import.meta.url);
  await mkdir(outputDir, { recursive: true });
  await writeFile(new URL(`multi-restaurant-rush-${runId}.json`, outputDir), JSON.stringify(report, null, 2));
}

console.log(JSON.stringify(report, null, 2));
if (report.error || report.phases.some((phase) => phase.failed > 0)) process.exitCode = 1;
