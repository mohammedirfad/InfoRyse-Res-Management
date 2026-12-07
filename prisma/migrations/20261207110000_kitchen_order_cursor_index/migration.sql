CREATE INDEX "Order_restaurantId_createdAt_id_desc_idx"
ON "Order"("restaurantId", "createdAt" DESC, "id" DESC);
