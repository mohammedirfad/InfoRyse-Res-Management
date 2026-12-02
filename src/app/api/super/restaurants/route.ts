import { z } from "zod";
import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { requireSuperAdmin, tenantErrorResponse } from "@/lib/tenant";
import { hashPassword } from "@/lib/auth";
import { slugify } from "@/lib/slug";
import { buildAccountSetupOtpEmailHtml } from "@/lib/email";
import { issueOtp } from "@/lib/auth";
import { generateQrToken } from "@/lib/qr";
import { getPublicAppUrl } from "@/lib/appUrl";
import { unstable_cache, revalidateTag } from "next/cache";
import { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

const getRestaurantStats = unstable_cache(async () => {
  const [total, active] = await Promise.all([
    db.restaurant.count(),
    db.restaurant.count({ where: { isActive: true } }),
  ]);
  return { total, active, suspended: total - active };
}, ["super-restaurant-registry-stats-v1"], { revalidate: 30, tags: ["super-restaurants-stats"] });

export async function GET(request: Request) {
  try {
    await requireSuperAdmin();
    const url = new URL(request.url);
    const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
    const limit = Math.min(50, Math.max(10, Number.parseInt(url.searchParams.get("limit") ?? "25", 10) || 25));
    const search = (url.searchParams.get("search") ?? "").trim().slice(0, 100);
    const status = url.searchParams.get("status") ?? "all";
    const where: any = {};
    if (status === "active") where.isActive = true;
    else if (status === "inactive") where.isActive = false;
    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { slug: { contains: search, mode: "insensitive" } },
        { ownerName: { contains: search, mode: "insensitive" } },
        { contactEmail: { contains: search, mode: "insensitive" } },
        { location: { contains: search, mode: "insensitive" } },
      ];
    }
    const [restaurants, filteredTotal, stats] = await Promise.all([db.restaurant.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true, name: true, slug: true, ownerName: true, contactEmail: true, contactPhone: true,
        location: true, plan: true, isActive: true, createdAt: true,
        _count: { select: { orders: { where: { NOT: { idempotencyKey: { startsWith: "assist_" } } } }, tables: { where: { deletedAt: null } } } },
        users: { where: { role: "OWNER" }, select: { id: true, email: true, name: true, phone: true } },
      },
    }), db.restaurant.count({ where }), getRestaurantStats()]);
    return Response.json({
      restaurants,
      pagination: { page, limit, total: filteredTotal, totalPages: Math.max(1, Math.ceil(filteredTotal / limit)) },
      stats,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return tenantErrorResponse(err);
  }
}

/** Guarantees a unique slug even if two restaurants share a name — no collision is possible. */
async function uniqueSlug(name: string) {
  const base = slugify(name) || "restaurant";
  let candidate = base;
  let suffix = 2;
  while (await db.restaurant.findUnique({ where: { slug: candidate } })) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

const BodySchema = z.object({
  name: z.string().trim().min(2, "Restaurant name must be at least 2 characters").max(100),
  ownerName: z.string().trim().min(2, "Owner name must be at least 2 characters"),
  ownerEmail: z.string().trim().email("Please provide a valid email address").transform((email) => email.toLowerCase()),
  ownerPhone: z.string().trim().min(7, "Please provide a valid phone number").max(20).optional().or(z.literal("")),
  location: z.string().trim().min(2, "Location is required").max(120),
  plan: z.enum(["Basic", "Pro", "Premium", "Enterprise"]).default("Pro"),
});

export async function POST(req: Request) {
  try {
    await requireSuperAdmin();
    const body = BodySchema.parse(await req.json());

    // Validate email uniqueness
    const existingUser = await db.user.findFirst({
      where: { email: { equals: body.ownerEmail, mode: "insensitive" } },
    });
    if (existingUser) {
      return Response.json(
        { code: "OWNER_EMAIL_IN_USE", error: `An account with email "${body.ownerEmail}" already exists. Use that restaurant account or enter a different owner email.` },
        { status: 409 }
      );
    }

    // Store only a hash of an inaccessible random password. The owner sets
    // their real password through the email OTP flow from /admin/login.
    const unissuedPassword = randomBytes(32).toString("base64url");

    const slug = await uniqueSlug(body.name);

    const created = await db.$transaction(async (tx: Parameters<Parameters<typeof db.$transaction>[0]>[0]) => {
      const r = await tx.restaurant.create({
        data: {
          name: body.name,
          slug,
          ownerName: body.ownerName,
          contactEmail: body.ownerEmail.toLowerCase(),
          contactPhone: body.ownerPhone || null,
          location: body.location,
          plan: body.plan,
          isActive: true,
        },
      });

      const passwordHash = await hashPassword(unissuedPassword);

      const owner = await tx.user.create({
        data: {
          email: body.ownerEmail.toLowerCase(),
          name: body.ownerName,
          phone: body.ownerPhone || null,
          passwordHash,
          role: "OWNER",
          restaurantId: r.id,
          mustChangePassword: true, // Forces password change on first login!
        },
      });

      // Seed essential default categories so Menu Management is immediately functional
      const DEFAULT_CATS = ["Main Course", "Starters & Appetizers", "Beverages & Drinks", "Desserts & Sweets", "Today's Specials"];
      for (let i = 0; i < DEFAULT_CATS.length; i++) {
        await tx.category.create({
          data: {
            restaurantId: r.id,
            name: DEFAULT_CATS[i],
            position: i + 1,
            isActive: true,
          },
        });
      }

      return { restaurant: r, ownerId: owner.id };
    });
    revalidateTag("super-restaurants-stats");

    const loginUrl = `${getPublicAppUrl(req.url)}/admin/login`;
    // Send the account setup OTP immediately, instead of asking the new owner
    // to request a second email after onboarding.
    let emailError: string | null = null;
    try {
      await issueOtp(created.ownerId, "PASSWORD_RESET", body.ownerEmail, (code) => ({
        subject: `Your InfoRyse setup code for ${created.restaurant.name}`,
        html: buildAccountSetupOtpEmailHtml({ code, restaurantName: created.restaurant.name, ownerName: body.ownerName, ownerEmail: body.ownerEmail, loginUrl }),
        text: `Welcome ${body.ownerName}. Your restaurant ${created.restaurant.name} is ready. Use setup code ${code} within 15 minutes. Sign in at ${loginUrl}, choose Forgot password, and use this code to set your password. Login email: ${body.ownerEmail}.`,
      }));
    } catch (error) {
      emailError = error instanceof Error ? error.message : "The setup email could not be sent.";
      console.error("[super:restaurant:create] Account created but setup email failed", { restaurantId: created.restaurant.id, error: emailError });
    }

    return Response.json(
      {
        restaurant: created.restaurant,
        credentials: {
          email: body.ownerEmail,
          loginUrl,
          emailSent: emailError === null,
          emailError,
        },
      },
      { status: 201 }
    );
  } catch (err: any) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || "Validation failed" }, { status: 400 });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return Response.json({ code: "OWNER_EMAIL_IN_USE", error: "That email address is already assigned to an account. Use a different owner email." }, { status: 409 });
    }
    return tenantErrorResponse(err);
  }
}
