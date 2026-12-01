import { db } from "@/lib/db";
import { getPublicMenuCategories } from "@/lib/publicMenuCache";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: { slug: string } }) {
  try {
    const restaurant = await db.restaurant.findUnique({
      where: { slug: params.slug },
      select: { id: true, name: true, openNow: true, isActive: true, logoUrl: true, contactPhone: true, discountActive: true, discountPercent: true, discountName: true },
    });
    if (!restaurant || !restaurant.isActive) return Response.json({ error: "Restaurant not found" }, { status: 404 });
    const categories = await getPublicMenuCategories(restaurant.id);
    return Response.json({
      restaurant: { name: restaurant.name, openNow: restaurant.openNow, logoUrl: restaurant.logoUrl, contactPhone: restaurant.contactPhone, discountActive: restaurant.discountActive, discountPercent: restaurant.discountPercent ?? 0, discountName: restaurant.discountName },
      categories,
    }, { headers: { "Cache-Control": "public, max-age=10, stale-while-revalidate=30" } });
  } catch (error) {
    console.error("[delivery-menu:get]", error);
    return Response.json({ error: "Could not load this menu. Please try again." }, { status: 500 });
  }
}
