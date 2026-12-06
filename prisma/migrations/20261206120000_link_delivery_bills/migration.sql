ALTER TABLE "Bill"
ADD COLUMN "deliveryOrderId" TEXT;

CREATE UNIQUE INDEX "Bill_deliveryOrderId_key"
ON "Bill"("deliveryOrderId");

ALTER TABLE "Bill"
ADD CONSTRAINT "Bill_deliveryOrderId_fkey"
FOREIGN KEY ("deliveryOrderId") REFERENCES "Order"("id")
ON DELETE SET NULL ON UPDATE CASCADE;