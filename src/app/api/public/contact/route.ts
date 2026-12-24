import { z } from "zod";
import { sendEmail } from "@/lib/email";
import { checkSharedRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const ContactSchema = z.object({
  name: z.string().trim().min(2, "Please enter your name.").max(100),
  email: z.string().trim().email("Please enter a valid email address.").max(254),
  phone: z.string().trim().max(30).optional().default(""),
  restaurant: z.string().trim().max(120).optional().default(""),
  message: z.string().trim().min(10, "Please add a short message.").max(3000),
  website: z.string().max(200).optional().default(""),
});

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] ?? character);
}

export async function POST(request: Request) {
  try {
    const body = ContactSchema.parse(await request.json());
    // Hidden honeypot field: quietly accept automated form fills without sending mail.
    if (body.website.trim()) return Response.json({ ok: true, message: "Thanks. Your message was sent." });

    const ip = request.headers.get("x-real-ip")?.trim()
      || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
      || "unknown";
    const limit = await checkSharedRateLimit(`landing-contact:${ip}`, 5, 15 * 60 * 1000);
    if (!limit.allowed) {
      return Response.json({ error: "Too many messages were sent. Please try again in a little while." }, { status: 429 });
    }

    const safeName = escapeHtml(body.name);
    const safeEmail = escapeHtml(body.email);
    const safePhone = escapeHtml(body.phone || "Not provided");
    const safeRestaurant = escapeHtml(body.restaurant || "Not provided");
    const safeMessage = escapeHtml(body.message).replace(/\r?\n/g, "<br>");
    const result = await sendEmail({
      to: process.env.PUBLIC_CONTACT_EMAIL || "superadmin@inforyse.com",
      subject: `Restaurant enquiry from ${body.name}`,
      html: `<div style="font-family:Arial,sans-serif;color:#14251d;max-width:640px;margin:auto"><h2 style="margin-bottom:20px">New InfoRyse restaurant enquiry</h2><table style="width:100%;border-collapse:collapse"><tr><td style="padding:9px;border-bottom:1px solid #e5e7eb"><b>Name</b></td><td style="padding:9px;border-bottom:1px solid #e5e7eb">${safeName}</td></tr><tr><td style="padding:9px;border-bottom:1px solid #e5e7eb"><b>Email</b></td><td style="padding:9px;border-bottom:1px solid #e5e7eb">${safeEmail}</td></tr><tr><td style="padding:9px;border-bottom:1px solid #e5e7eb"><b>Phone</b></td><td style="padding:9px;border-bottom:1px solid #e5e7eb">${safePhone}</td></tr><tr><td style="padding:9px;border-bottom:1px solid #e5e7eb"><b>Restaurant</b></td><td style="padding:9px;border-bottom:1px solid #e5e7eb">${safeRestaurant}</td></tr></table><h3 style="margin:24px 0 8px">Message</h3><p style="line-height:1.6">${safeMessage}</p></div>`,
      text: `New InfoRyse restaurant enquiry\n\nName: ${body.name}\nEmail: ${body.email}\nPhone: ${body.phone || "Not provided"}\nRestaurant: ${body.restaurant || "Not provided"}\n\nMessage:\n${body.message}`,
    });

    if (!result.success) return Response.json({ error: result.error || "We could not send your message. Please call us instead." }, { status: 502 });
    return Response.json({ ok: true, message: "Thanks. Your message was sent to the InfoRyse team." });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message || "Please check the details and try again." }, { status: 400 });
    console.error("[public:contact] Message delivery failed", error);
    return Response.json({ error: "We could not send your message right now. Please call us instead." }, { status: 500 });
  }
}
