import { readFile } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";

const marker = process.argv[2];
const confirm = process.argv.includes("--delete");
const expected = Number(process.argv.find((arg) => arg.startsWith("--expected="))?.split("=")[1] ?? 100);
if (!marker || !/^[A-Z0-9]{6,16}$/.test(marker)) {
  throw new Error("Usage: node scripts/cleanup-rush-test.mjs <RUN_MARKER> [--expected=100] [--delete]");
}
if (!Number.isInteger(expected) || expected < 1 || expected > 200) throw new Error("Expected count must be from 1 through 200.");

const envText = await readFile(".env", "utf8");
for (const line of envText.split(/\r?\n/)) {
  const match = line.match(/^\s*DATABASE_URL\s*=\s*(.*?)\s*$/);
  if (!match) continue;
  process.env.DATABASE_URL = match[1].replace(/^(\"|')(.*)\1$/, "$2");
  break;
}
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured in .env.");
const databaseUrl = new URL(process.env.DATABASE_URL);
databaseUrl.searchParams.set("pgbouncer", "true");
databaseUrl.searchParams.set("connection_limit", "1");
databaseUrl.searchParams.set("pool_timeout", "10");
process.env.DATABASE_URL = databaseUrl.toString();

const db = new PrismaClient({ log: ["error"] });
try {
  const tables = await db.table.findMany({
    where: { section: `QA-${marker}`, label: { startsWith: "QAR" } },
    select: { id: true, restaurantId: true },
  });
  if (!tables.length) {
    console.log(JSON.stringify({ marker, matchedTables: 0, deleted: false }));
  } else {
  const tableIds = tables.map((table) => table.id);
  const restaurantIds = [...new Set(tables.map((table) => table.restaurantId))];
  if (restaurantIds.length !== 1) throw new Error("QA marker matched tables across multiple restaurants; refusing cleanup.");
  const sessions = await db.tableSession.findMany({ where: { restaurantId: restaurantIds[0], tableId: { in: tableIds } }, select: { id: true } });
  const sessionIds = sessions.map((session) => session.id);
  const orders = await db.order.findMany({
    where: {
      restaurantId: restaurantIds[0],
      tableId: { in: tableIds },
      OR: [
        { customerName: { startsWith: `QARUSH-${marker}-`, mode: "insensitive" } },
        { customerName: { startsWith: `${marker} BILL CHECK`, mode: "insensitive" } },
      ],
      orderType: "DINE_IN",
    },
    select: { id: true },
  });
  const orderIds = orders.map((order) => order.id);
  const existingBills = await db.bill.count({ where: { restaurantId: restaurantIds[0], tableId: { in: tableIds } } });
  const summary = { marker, matchedTables: tableIds.length, matchedSessions: sessionIds.length, matchedOrders: orderIds.length, matchedBills: existingBills, deleted: false };
  if (!confirm) {
    console.log(JSON.stringify(summary));
  } else {

  await db.$transaction(async (tx) => {
    if (tableIds.length !== expected || orderIds.length !== expected) {
      throw new Error(`Expected exactly ${expected} marker tables and ${expected} marker orders. Refusing deletion (${tableIds.length} tables, ${orderIds.length} orders).`);
    }
    if (orderIds.length) {
      await tx.orderStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
      await tx.orderDeliveryStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
      await tx.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
    }
    if (tableIds.length) {
      await tx.serviceRequest.deleteMany({ where: { restaurantId: restaurantIds[0], tableId: { in: tableIds } } });
      await tx.tableReservation.deleteMany({ where: { restaurantId: restaurantIds[0], tableId: { in: tableIds } } });
      await tx.bill.deleteMany({ where: { restaurantId: restaurantIds[0], tableId: { in: tableIds } } });
    }
    await tx.order.deleteMany({ where: { id: { in: orderIds }, restaurantId: restaurantIds[0] } });
    await tx.tableSession.deleteMany({ where: { id: { in: sessionIds }, restaurantId: restaurantIds[0], tableId: { in: tableIds } } });
    await tx.table.deleteMany({ where: { id: { in: tableIds }, restaurantId: restaurantIds[0], section: `QA-${marker}`, label: { startsWith: "QAR" } } });
  }, { maxWait: 10_000, timeout: 30_000 });
  console.log(JSON.stringify({ ...summary, deleted: true }));
  }
  }
} finally {
  await db.$disconnect();
}
