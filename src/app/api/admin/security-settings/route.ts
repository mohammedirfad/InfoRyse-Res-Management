import { z } from "zod";
import { db } from "@/lib/db";
import { requireRestaurantUser, tenantErrorResponse } from "@/lib/tenant";

export const dynamic = "force-dynamic";

const Schema = z.object({ sessionTimeoutMinutes: z.union([z.literal(15), z.literal(30), z.literal(60), z.literal(240), z.literal(720)]) });

export async function GET() {
  try {
    const { userId, role } = await requireRestaurantUser();
    if (role !== "OWNER") return Response.json({ error: "Only the restaurant owner can change security settings." }, { status: 403 });
    const user = await db.user.findUnique({ where: { id: userId }, select: { sessionTimeoutMinutes: true } });
    if (!user) return Response.json({ error: "User not found." }, { status: 404 });
    return Response.json({ sessionTimeoutMinutes: user.sessionTimeoutMinutes }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return tenantErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const { userId, role } = await requireRestaurantUser();
    if (role !== "OWNER") return Response.json({ error: "Only the restaurant owner can change security settings." }, { status: 403 });
    const body = Schema.parse(await request.json());
    const user = await db.user.update({ where: { id: userId }, data: body, select: { sessionTimeoutMinutes: true } });
    return Response.json({ ok: true, sessionTimeoutMinutes: user.sessionTimeoutMinutes, message: "Session timeout saved. It will apply the next time you sign in." }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message || "Invalid security settings." }, { status: 400 });
    return tenantErrorResponse(error);
  }
}
