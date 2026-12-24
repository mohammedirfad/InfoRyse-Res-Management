import { z } from "zod";
import { db } from "@/lib/db";
import { requireSuperAdmin, tenantErrorResponse } from "@/lib/tenant";
import { invalidatePublicMenu } from "@/lib/publicMenuCache";
import { Prisma } from "@prisma/client";
import { revalidateTag } from "next/cache";

export const dynamic = "force-dynamic";

const UpdateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  ownerName: z.string().trim().min(2).optional(),
  contactEmail: z.string().trim().email().transform((email) => email.toLowerCase()).optional(),
  contactPhone: z.string().trim().max(20).optional().nullable(),
  location: z.string().trim().max(120).optional().nullable(),
  plan: z.string().trim().max(50).optional(),
});

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  try {
    await requireSuperAdmin();
    const body = UpdateSchema.parse(await req.json());

    if (body.contactEmail) {
      const [owner, matchingUser] = await Promise.all([
        db.user.findFirst({ where: { restaurantId: params.id, role: "OWNER" }, select: { id: true } }),
        db.user.findFirst({ where: { email: { equals: body.contactEmail, mode: "insensitive" } }, select: { id: true, restaurantId: true } }),
      ]);
      if (matchingUser && matchingUser.id !== owner?.id) {
        return Response.json({ code: "OWNER_EMAIL_IN_USE", error: "That email address already belongs to another account. Use a unique owner email." }, { status: 409 });
      }
    }

    const updated = await db.$transaction(async (tx) => {
      const r = await tx.restaurant.update({
        where: { id: params.id },
        data: {
          ...(body.name ? { name: body.name } : {}),
          ...(body.ownerName !== undefined ? { ownerName: body.ownerName } : {}),
          ...(body.contactEmail !== undefined ? { contactEmail: body.contactEmail } : {}),
          ...(body.contactPhone !== undefined ? { contactPhone: body.contactPhone } : {}),
          ...(body.location !== undefined ? { location: body.location } : {}),
          ...(body.plan !== undefined ? { plan: body.plan } : {}),
        },
      });

      // Update primary owner user details if email or name changed
      if (body.contactEmail || body.ownerName || body.contactPhone) {
        const ownerUser = await tx.user.findFirst({
          where: { restaurantId: params.id, role: "OWNER" },
        });
        if (ownerUser) {
          await tx.user.update({
            where: { id: ownerUser.id },
            data: {
              ...(body.contactEmail ? { email: body.contactEmail } : {}),
              ...(body.ownerName ? { name: body.ownerName } : {}),
              ...(body.contactPhone ? { phone: body.contactPhone } : {}),
            },
          });
        }
      }

      return r;
    });
    invalidatePublicMenu(updated.id);

    return Response.json({ restaurant: updated });
  } catch (err: any) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || "Invalid input" }, { status: 400 });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return Response.json({ code: "OWNER_EMAIL_IN_USE", error: "That email address is already assigned to another account." }, { status: 409 });
    }
    return tenantErrorResponse(err);
  }
}

const DeleteSchema = z.object({ confirmationName: z.string().trim().min(1).max(100) });

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  try {
    await requireSuperAdmin();
    const body = DeleteSchema.parse(await req.json());
    const restaurant = await db.restaurant.findUnique({
      where: { id: params.id },
      select: { id: true, name: true, slug: true },
    });
    if (!restaurant) return Response.json({ error: "Restaurant not found." }, { status: 404 });
    if (body.confirmationName !== restaurant.name) {
      return Response.json({ error: "The restaurant name does not match. Nothing was deleted." }, { status: 400 });
    }

    await db.$transaction(async (tx) => {
      const users = await tx.user.findMany({ where: { restaurantId: restaurant.id }, select: { id: true } });
      const userIds = users.map((user) => user.id);

      await tx.otpCode.deleteMany({ where: { userId: { in: userIds } } });
      await tx.serviceRequest.deleteMany({ where: { restaurantId: restaurant.id } });
      await tx.tableReservation.deleteMany({ where: { restaurantId: restaurant.id } });
      await tx.bill.deleteMany({ where: { restaurantId: restaurant.id } });

      const orders = await tx.order.findMany({ where: { restaurantId: restaurant.id }, select: { id: true } });
      const orderIds = orders.map((order) => order.id);
      await tx.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
      await tx.orderStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
      await tx.orderDeliveryStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
      await tx.order.deleteMany({ where: { restaurantId: restaurant.id } });

      await tx.tableSession.deleteMany({ where: { restaurantId: restaurant.id } });
      await tx.menuItem.deleteMany({ where: { restaurantId: restaurant.id } });
      await tx.category.deleteMany({ where: { restaurantId: restaurant.id } });
      await tx.table.deleteMany({ where: { restaurantId: restaurant.id } });
      await tx.supportTicket.deleteMany({ where: { restaurantId: restaurant.id } });
      await tx.user.deleteMany({ where: { restaurantId: restaurant.id } });
      await tx.restaurant.delete({ where: { id: restaurant.id } });
    }, { maxWait: 10_000, timeout: 30_000 });

    invalidatePublicMenu(restaurant.id);
    revalidateTag("super-restaurants-stats");
    return Response.json({ ok: true, deletedRestaurantId: restaurant.id, message: `${restaurant.name} and its restaurant data were permanently deleted.` });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message || "Type the restaurant name to confirm." }, { status: 400 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      return Response.json({ error: "Restaurant not found. It may already have been deleted." }, { status: 404 });
    }
    return tenantErrorResponse(error);
  }
}
