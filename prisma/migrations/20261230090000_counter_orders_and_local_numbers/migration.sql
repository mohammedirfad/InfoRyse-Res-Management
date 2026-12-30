BEGIN;

-- Keep historical order numbers. No insert may cross the switch from
-- the shared sequence to restaurant-local allocation during the backfill.
ALTER TABLE "Order" ALTER COLUMN "orderNumber" SET DEFAULT 0;
UPDATE "Restaurant" AS r
SET "nextOrderNumber" = COALESCE((
  SELECT MAX(o."orderNumber") FROM "Order" AS o WHERE o."restaurantId" = r.id
), 0) + 1;

CREATE FUNCTION "assignRestaurantOrderNumber"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  -- A row update serializes writers at one restaurant only. Failed inserts
  -- roll the increment back along with the rest of the order.
  UPDATE public."Restaurant"
    SET "nextOrderNumber" = "nextOrderNumber" + 1
    WHERE id = NEW."restaurantId"
    RETURNING "nextOrderNumber" - 1 INTO STRICT NEW."orderNumber";
  RETURN NEW;
END;
$$;

CREATE TRIGGER "restaurantOrderNumber" BEFORE INSERT ON "Order"
FOR EACH ROW EXECUTE FUNCTION "assignRestaurantOrderNumber"();

ALTER TABLE "Bill" ADD COLUMN "counterOrderId" TEXT;
CREATE UNIQUE INDEX "Bill_counterOrderId_key" ON "Bill"("counterOrderId");
ALTER TABLE "Bill" ADD CONSTRAINT "Bill_counterOrderId_fkey"
  FOREIGN KEY ("counterOrderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
