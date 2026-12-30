ALTER TABLE "Order" ADD COLUMN "counterRevision" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "CounterOrderEdit" (
  "orderId" TEXT NOT NULL REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "revision" INTEGER NOT NULL,
  "requestId" TEXT NOT NULL,
  "changedBy" TEXT NOT NULL,
  "previousCents" INTEGER NOT NULL,
  "totalCents" INTEGER NOT NULL,
  "paymentMethod" TEXT NOT NULL,
  "previousItems" TEXT NOT NULL,
  "revisedItems" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("orderId","revision")
);
CREATE UNIQUE INDEX "CounterOrderEdit_orderId_requestId_key" ON "CounterOrderEdit" ("orderId","requestId");
