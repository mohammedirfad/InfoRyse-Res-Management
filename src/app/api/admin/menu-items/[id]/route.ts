import { menuOptionFields } from "@/lib/menuPricing";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireRestaurantUser, tenantErrorResponse } from "@/lib/tenant";
import { invalidatePublicMenu } from "@/lib/publicMenuCache";

export const dynamic = "force-dynamic";

const PatchSchema = z.object({
  ...menuOptionFields,
  isAvailable:  z.boolean().optional(),
  priceCents:   z.number().int().min(0).max(2147483647).optional(),
  name: z.string().trim().min(1).max(100).optional(),
  description:  z.string().max(1000).nullable().optional(),
  categoryId:   z.string().min(1).optional(),
  isVeg:        z.boolean().optional(),
  imageUrl:     z.string().nullable().optional(),
  isBestseller: z.boolean().optional(),
  isPopular:    z.boolean().optional(),
  isChefsPick:  z.boolean().optional(),
  isTodaySpecial: z.boolean().optional(),
});

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  try {
    const { restaurantId } = await requireRestaurantUser();
    const body = PatchSchema.parse(await req.json());
    if (body.sizes?.length) body.priceCents = Math.min(...body.sizes.map(size => size.priceCents));

    const item = await db.menuItem.findFirst({ where: { id: params.id, restaurantId } });
    if (!item) return Response.json({ error: "Not found" }, { status: 404 });

    if (body.categoryId && !await db.category.findFirst({ where: { id: body.categoryId, restaurantId, deletedAt: null }, select: { id: true } })) {
      return Response.json({ error: "Invalid category" }, { status: 400 });
    }
    if (!body.sizes && Array.isArray(item.sizes) && item.sizes.length && body.priceCents !== undefined) {
      return Response.json({ error: "Edit prices in the size list." }, { status: 400 });
    }
    if (!(body.isCombo ?? item.isCombo)) body.comboImageUrl = null;
    const primary = body.imageUrl === undefined ? item.imageUrl : body.imageUrl;
    if (!primary && (body.comboImageUrl === undefined ? item.comboImageUrl : body.comboImageUrl)) {
      return Response.json({ error: "Add a main photo for the combo first." }, { status: 400 });
    }
    const updated = await db.menuItem.update({ where: { id: item.id }, data: body });
    invalidatePublicMenu(restaurantId);
    return Response.json({ item: updated });
  } catch (err) {
    if (err instanceof z.ZodError) return Response.json({ error: err.issues[0].message }, { status: 400 });
    return tenantErrorResponse(err);
  }
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  try {
    const { restaurantId } = await requireRestaurantUser();
    const item = await db.menuItem.findFirst({ where: { id: params.id, restaurantId } });
    if (!item) return Response.json({ error: "Not found" }, { status: 404 });
    await db.menuItem.update({ where: { id: item.id }, data: { deletedAt: new Date() } });
    invalidatePublicMenu(restaurantId);
    return Response.json({ ok: true });
  } catch (err) {
    return tenantErrorResponse(err);
  }
}
