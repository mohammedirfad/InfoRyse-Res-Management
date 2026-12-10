import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireFastRestaurantUser, requireRestaurantUser, tenantErrorResponse } from "@/lib/tenant";
import { hashPassword } from "@/lib/auth";
import { buildStaffTemporaryPasswordEmailHtml, sendEmail } from "@/lib/email";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { restaurantId, role } = await requireFastRestaurantUser();
    if (role !== "OWNER") {
      return Response.json({ error: "Access denied. Only owners can access staff management." }, { status: 403 });
    }
    const staff = await db.user.findMany({
      where: { restaurantId },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    });
    return Response.json({ staff });
  } catch (err) {
    return tenantErrorResponse(err);
  }
}

const CreateSchema = z.object({
  name: z.string().trim().min(2, "Name is required"),
  email: z.string().trim().email("Valid email required"),
  phone: z.string().trim().optional(),
  role: z.enum(["OWNER", "STAFF", "KITCHEN"]).default("STAFF"),
});

export async function POST(req: Request) {
  try {
    const { restaurantId, role } = await requireRestaurantUser();
    if (role !== "OWNER") {
      return Response.json({ error: "Access denied. Only owners can add staff." }, { status: 403 });
    }
    const body = CreateSchema.parse(await req.json());

    const existing = await db.user.findUnique({
      where: { email: body.email.toLowerCase() },
    });
    if (existing) {
      return Response.json({ error: "A user with this email already exists." }, { status: 400 });
    }

    const restaurant = await db.restaurant.findUnique({ where: { id: restaurantId }, select: { name: true } });
    if (!restaurant) return Response.json({ error: "Restaurant not found." }, { status: 404 });

    // Generate the one-time credential server-side so admins do not choose or
    // reuse weak passwords. The account is forced through password change on
    // the first successful login.
    const temporaryPassword = randomBytes(18).toString("base64url");
    const passwordHash = await hashPassword(temporaryPassword);
    const user = await db.user.create({
      data: {
        restaurantId,
        email: body.email.toLowerCase(),
        name: body.name,
        phone: body.phone || null,
        role: body.role,
        passwordHash,
        mustChangePassword: true,
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        createdAt: true,
      },
    });

    const appUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "https://app.inforyse.com")).replace(/\/$/, "");
    const loginUrl = `${appUrl}${body.role === "KITCHEN" ? "/kitchen/login" : "/admin/login"}`;
    const emailResult = await sendEmail({
      to: user.email,
      subject: `Your ${restaurant.name} InfoRyse login`,
      html: buildStaffTemporaryPasswordEmailHtml({
        name: body.name,
        restaurantName: restaurant.name,
        email: user.email,
        password: temporaryPassword,
        loginUrl,
      }),
      text: `Hello ${body.name},\n\nYour InfoRyse account for ${restaurant.name} is ready.\nLogin: ${loginUrl}\nEmail: ${user.email}\nTemporary password: ${temporaryPassword}\n\nYou must change this temporary password immediately after your first sign-in. Do not forward this email.`,
    });
    if (!emailResult.success) {
      await db.user.delete({ where: { id: user.id } });
      return Response.json({ error: emailResult.error || "Could not deliver the staff login email. Check the configured email provider and retry." }, { status: 502 });
    }

    return Response.json({ staff: user, emailSent: true }, { status: 201 });
  } catch (err: any) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || "Validation failed" }, { status: 400 });
    }
    return tenantErrorResponse(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const { restaurantId, role } = await requireRestaurantUser();
    if (role !== "OWNER") {
      return Response.json({ error: "Access denied. Only owners can remove staff." }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) return Response.json({ error: "Staff ID required" }, { status: 400 });

    const target = await db.user.findFirst({ where: { id, restaurantId } });
    if (!target) return Response.json({ error: "Staff member not found" }, { status: 404 });

    await db.user.delete({ where: { id: target.id } });
    return Response.json({ ok: true });
  } catch (err) {
    return tenantErrorResponse(err);
  }
}
