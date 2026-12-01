CREATE TYPE "DeliveryStatus" AS ENUM (
  'AWAITING_CONFIRMATION',
  'CONFIRMED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED'
);

ALTER TABLE "Order"
  ADD COLUMN "deliveryStatus" "DeliveryStatus",
  ADD COLUMN "deliveryAddress" TEXT,
  ADD COLUMN "deliveryLatitude" DOUBLE PRECISION,
  ADD COLUMN "deliveryLongitude" DOUBLE PRECISION,
  ADD COLUMN "deliveryTrackingToken" TEXT;

CREATE UNIQUE INDEX "Order_deliveryTrackingToken_key" ON "Order"("deliveryTrackingToken");
CREATE INDEX "Order_restaurantId_orderType_status_createdAt_idx"
  ON "Order"("restaurantId", "orderType", "status", "createdAt" DESC);

CREATE TABLE "OrderDeliveryStatusHistory" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "status" "DeliveryStatus" NOT NULL,
  "changedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrderDeliveryStatusHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OrderDeliveryStatusHistory_orderId_createdAt_idx"
  ON "OrderDeliveryStatusHistory"("orderId", "createdAt");

ALTER TABLE "OrderDeliveryStatusHistory"
  ADD CONSTRAINT "OrderDeliveryStatusHistory_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE POLICY "inforyse_delivery_realtime_select"
ON realtime.messages
FOR SELECT
TO authenticated
USING (
  realtime.messages.extension = 'broadcast'
  AND realtime.topic() = 'delivery:' || (SELECT auth.jwt() ->> 'delivery_tracking_token')
  AND (SELECT auth.jwt() ->> 'delivery_tracking_token') IS NOT NULL
);
