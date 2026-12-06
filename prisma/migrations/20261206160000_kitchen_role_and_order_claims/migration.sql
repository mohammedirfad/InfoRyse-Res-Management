ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'KITCHEN';

ALTER TABLE "Order"
ADD COLUMN "kitchenClaimedById" TEXT,
ADD COLUMN "kitchenClaimedAt" TIMESTAMP(3);

CREATE INDEX "Order_restaurantId_status_kitchenClaimedAt_idx"
ON "Order"("restaurantId", "status", "kitchenClaimedAt");

ALTER TABLE "Order"
ADD CONSTRAINT "Order_kitchenClaimedById_fkey"
FOREIGN KEY ("kitchenClaimedById") REFERENCES "User"("id")
ON DELETE SET NULL ON UPDATE CASCADE;