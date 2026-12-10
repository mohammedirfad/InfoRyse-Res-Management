import nodemailer from "nodemailer";
import { Resend } from "resend";

const smtpUser = process.env.SMTP_USER || "";
const smtpPass = process.env.SMTP_PASS || "";
const resendApiKey = process.env.RESEND_API_KEY || "";
const resend = resendApiKey ? new Resend(resendApiKey) : null;

export const DEFAULT_FROM = process.env.EMAIL_FROM || (smtpUser ? `InfoRyse Operating System <${smtpUser}>` : "");

export type SendEmailOptions = {
  to: string;
  subject: string;
  html: string;
  text?: string;
};

export type EmailDeliveryResult = { success: boolean; error?: string; providerCode?: string | number };

export type OtpEmailContent = { subject: string; html: string; text: string };

function htmlToPlainText(html: string): string {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<br\s*[\/]?>/gi, "\n")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<\/td>/gi, "  ")
    .replace(/<h[1-6][^>]*>/gi, "\n\n")
    .replace(/<\/h[1-6]>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Sends real email to the recipient's inbox using Gmail SMTP (testerqa852@gmail.com)
 * or Resend. If no credentials are provided in .env, prints rich diagnostic logs.
 */
export async function sendEmail({
  to,
  subject,
  html,
  text,
}: SendEmailOptions): Promise<EmailDeliveryResult> {
  try {
    const plainText = text || htmlToPlainText(html);
    const resendFrom = process.env.RESEND_FROM_EMAIL || process.env.EMAIL_FROM;
    if (resend && resendFrom) {
      const from = resendFrom;
      const response = await resend.emails.send({ from, to, subject, html, text: plainText });
      if (response.error) {
        const providerCode = "statusCode" in response.error ? (response.error as { statusCode?: number }).statusCode : undefined;
        console.error("[Email:Resend] Delivery failed", { statusCode: providerCode, name: response.error.name });
        return { success: false, error: response.error.message, providerCode };
      }
      if (!response.data?.id) return { success: false, error: "Resend did not confirm the message." };
      console.info(`[Email:Resend] Accepted message ${response.data.id} for ${to}`);
      return { success: true };
    }
    if (smtpUser && smtpPass) {
      const smtpHost = process.env.SMTP_HOST || "smtp.gmail.com";
      const smtpPort = Number.parseInt(process.env.SMTP_PORT ?? "465", 10) || 465;
      const smtpSecure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE.toLowerCase() === "true" : smtpPort === 465;
      const smtpPassword = smtpHost.includes("gmail.com") ? smtpPass.replace(/\s+/g, "") : smtpPass;
      const transporter = nodemailer.createTransport({
        host: smtpHost, port: smtpPort, secure: smtpSecure,
        connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
        auth: { user: smtpUser, pass: smtpPassword },
      });
      const info = await transporter.sendMail({ from: DEFAULT_FROM, to, subject, html, text: plainText });
      console.info(`[Email:SMTP] Accepted message ${info.messageId} for ${to}`);
      return { success: true };
    }

    if (resend && !resendFrom) {
      console.error("[Email] Resend API key is set but no verified sender address is configured.");
      return { success: false, error: "Setup email could not be delivered. Configure an approved email sender for this deployment, then retry." };
    }
    console.error("[Email] No outbound email provider is configured for this deployment.");
    return { success: false, error: "Setup email could not be delivered because outbound email is not configured for this deployment. Configure email, then retry." };
  } catch (err: any) {
    const providerCode = err?.responseCode ?? err?.statusCode ?? err?.code;
    const responseCode = Number(err?.responseCode);
    const safeError = Number.isFinite(responseCode) && responseCode >= 400
      ? `SMTP ${responseCode}: the mail server rejected delivery. Check the sender authentication and recipient address.`
      : err?.code === "EAUTH"
        ? "SMTP authentication failed. Check the mail username and app password."
      : err?.code === "ETIMEDOUT" || err?.code === "ECONNECTION"
        ? "The mail server timed out. Please retry in a moment."
        : err?.message || "Failed to deliver email";
    console.error("[Email] Send exception", { providerCode, message: safeError });
    return { success: false, error: safeError, providerCode };
  }
}

function escapeEmailHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
}

export function buildStaffTemporaryPasswordEmailHtml({
  name, restaurantName, email, password, loginUrl,
}: { name: string; restaurantName: string; email: string; password: string; loginUrl: string }) {
  const safeName = escapeEmailHtml(name);
  const safeRestaurant = escapeEmailHtml(restaurantName);
  const safeEmail = escapeEmailHtml(email);
  const safePassword = escapeEmailHtml(password);
  const safeLoginUrl = escapeEmailHtml(loginUrl);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Your InfoRyse staff login</title></head>
<body style="margin:0;padding:28px;background:#f3f6f4;font-family:Arial,sans-serif;color:#17231c"><main style="max-width:540px;margin:auto;background:#fff;border:1px solid #e2e8f0;border-radius:20px;overflow:hidden">
<header style="padding:26px 30px;background:#102b20;color:#fff"><p style="margin:0;color:#f6d36f;font-size:11px;font-weight:bold;letter-spacing:2px;text-transform:uppercase">Staff account</p><h1 style="margin:9px 0 0;font-size:24px">Welcome to ${safeRestaurant}</h1></header>
<section style="padding:28px 30px"><p>Hello ${safeName},</p><p>Your InfoRyse account is ready. Use these temporary credentials to sign in:</p>
<p style="margin:20px 0 6px;color:#64748b;font-size:12px;font-weight:bold;text-transform:uppercase">Login email</p><p style="margin:0;padding:12px 14px;border:1px solid #e2e8f0;border-radius:10px;font-family:monospace">${safeEmail}</p>
<p style="margin:16px 0 6px;color:#64748b;font-size:12px;font-weight:bold;text-transform:uppercase">Temporary password</p><p style="margin:0;padding:14px;border:1px solid #f3dc8a;border-radius:10px;background:#fff9e6;color:#102b20;font-family:monospace;font-size:18px;font-weight:bold;letter-spacing:1px;word-break:break-all">${safePassword}</p>
<p style="margin:20px 0;text-align:center"><a href="${safeLoginUrl}" style="display:inline-block;padding:13px 22px;border-radius:12px;background:#102b20;color:#fff;text-decoration:none;font-weight:bold">Sign in to InfoRyse</a></p>
<div style="padding:14px;border-left:4px solid #d4a94c;background:#fffbeb;color:#713f12;font-size:13px;line-height:1.55"><strong>Required:</strong> This is a temporary password. You will be asked to choose a new password immediately after your first sign-in. Do not forward this email.</div></section>
<footer style="padding:16px 30px;border-top:1px solid #e2e8f0;color:#94a3b8;font-size:11px;text-align:center">InfoRyse Restaurant Operations</footer></main></body></html>`;
}

export function buildAccountSetupOtpEmailHtml({
  code, restaurantName, ownerName, ownerEmail, loginUrl,
}: { code: string; restaurantName: string; ownerName: string; ownerEmail: string; loginUrl: string }) {
  const safeRestaurant = escapeEmailHtml(restaurantName);
  const safeName = escapeEmailHtml(ownerName);
  const safeEmail = escapeEmailHtml(ownerEmail);
  const safeLoginUrl = escapeEmailHtml(loginUrl);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Set up your InfoRyse account</title></head>
<body style="margin:0;padding:28px;background:#f4f7f5;font-family:Arial,sans-serif;color:#17231c"><main style="max-width:520px;margin:auto;background:#fff;border:1px solid #e2e8f0;border-radius:20px;overflow:hidden">
<header style="padding:28px;background:#132a1e;color:white"><p style="margin:0;color:#f5d98b;font-size:12px;font-weight:bold;letter-spacing:2px;text-transform:uppercase">Restaurant account setup</p><h1 style="margin:10px 0 0;font-size:24px">Welcome to InfoRyse</h1></header>
<section style="padding:28px"><p>Hello ${safeName},</p><p>Your restaurant <strong>${safeRestaurant}</strong> is ready. Use this verification code to set your owner password:</p>
<p style="margin:24px 0;padding:18px;text-align:center;border-radius:14px;background:#fef7df;color:#132a1e;font-family:monospace;font-size:34px;font-weight:bold;letter-spacing:8px">${escapeEmailHtml(code)}</p>
<p style="font-size:13px;color:#64748b">This code expires in 15 minutes. Never share it. Login email: <strong>${safeEmail}</strong></p>
<p style="margin:24px 0;text-align:center"><a href="${safeLoginUrl}" style="display:inline-block;padding:13px 22px;border-radius:12px;background:#132a1e;color:white;text-decoration:none;font-weight:bold">Open restaurant admin</a></p>
<p style="font-size:13px;color:#64748b">On the login screen, choose <strong>Forgot password</strong>, enter this code, and set your password.</p></section></main></body></html>`;
}
/**
 * Generates an onboarding email with the shared admin URL and password-reset instructions.
 */
export function buildOnboardingEmailHtml({
  restaurantName,
  ownerName,
  ownerEmail,
  loginUrl,
  slug,
}: {
  restaurantName: string;
  ownerName: string;
  ownerEmail: string;
  loginUrl: string;
  slug: string;
}): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Welcome to InfoRyse</title>
  <style>
    body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0b111e; color: #1e293b; }
    .wrapper { max-width: 600px; margin: 40px auto; background: #ffffff; border-radius: 20px; overflow: hidden; box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.25); border: 1px solid #e2e8f0; }
    .header { background: linear-gradient(135deg, #0b1736 0%, #172554 50%, #1e3a8a 100%); padding: 40px 32px; text-align: center; color: #ffffff; position: relative; }
    .badge { display: inline-block; background: rgba(255, 255, 255, 0.15); border: 1px solid rgba(255, 255, 255, 0.25); border-radius: 9999px; padding: 4px 14px; font-size: 11px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; margin-bottom: 16px; color: #93c5fd; }
    .brand-title { font-size: 26px; font-weight: 800; letter-spacing: -0.02em; margin: 0 0 6px 0; color: #ffffff; }
    .brand-sub { font-size: 14px; color: #94a3b8; margin: 0; font-weight: 400; }
    .content { padding: 36px 32px; }
    .salutation { font-size: 18px; font-weight: 700; color: #0f172a; margin-top: 0; margin-bottom: 12px; }
    .lead-text { font-size: 15px; line-height: 1.6; color: #475569; margin-bottom: 24px; }
    
    /* Credentials Card */
    .card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px; margin-bottom: 28px; }
    .card-title { font-size: 13px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; margin: 0 0 16px 0; }
    
    /* Security Warning */
    .security-notice { background: #fffbeb; border-left: 4px solid #f59e0b; padding: 16px; border-radius: 8px; margin-bottom: 28px; }
    .security-notice h4 { margin: 0 0 6px 0; font-size: 14px; color: #92400e; font-weight: 700; }
    .security-notice p { margin: 0; font-size: 13px; line-height: 1.5; color: #b45309; }

    /* CTA Button */
    .cta-container { text-align: center; margin: 32px 0; }
    .cta-btn { display: inline-block; background: #1e3a8a; color: #ffffff !important; text-decoration: none; font-weight: 700; font-size: 15px; padding: 16px 36px; border-radius: 14px; box-shadow: 0 10px 15px -3px rgba(30, 58, 138, 0.3); }
    
    /* Features Grid */
    .features-section { border-top: 1px solid #f1f5f9; padding-top: 24px; margin-top: 24px; }
    .features-title { font-size: 13px; font-weight: 700; color: #475569; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 14px; }
    .feature-item { font-size: 13px; color: #64748b; line-height: 1.6; margin-bottom: 8px; }
    
    /* Footer */
    .footer { background: #f8fafc; padding: 24px 32px; border-top: 1px solid #e2e8f0; text-align: center; font-size: 12px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="wrapper">
    <div class="header">
      <div class="badge">Enterprise Partner Onboarding</div>
      <h1 class="brand-title">InfoRyse Operating System</h1>
      <p class="brand-sub">Smart QR Ordering · Kitchen Display System · Real-time Billing</p>
    </div>
    <div class="content">
      <h2 class="salutation">Welcome, ${ownerName || "Partner"}! 👋</h2>
      <p class="lead-text">
        Your restaurant <strong>${restaurantName}</strong> has been registered on the <strong>InfoRyse POS & Operations Platform</strong>. Use the secure password reset flow to set your account password.
      </p>

      <div class="card">
        <h3 class="card-title">🔐 Administrative Access Credentials</h3>
        <table style="width: 100%; border-collapse: collapse;">
          <tr>
            <td style="padding: 8px 0; font-size: 13px; color: #64748b; font-weight: 500;">Restaurant Portal:</td>
            <td style="padding: 8px 0; text-align: right; font-size: 14px; font-weight: 700; color: #0f172a;">${restaurantName} (/${slug})</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; font-size: 13px; color: #64748b; font-weight: 500;">Login Email:</td>
            <td style="padding: 8px 0; text-align: right; font-size: 14px; font-weight: 700; color: #0f172a; font-family: monospace;">${ownerEmail}</td>
          </tr>
        </table>
      </div>

      <div class="security-notice">
        <h4>🔒 Mandatory Security Action Required</h4>
        <p>
          No password is included in this email. Open the portal and choose <strong>Forgot password</strong> to verify your email and set a password securely.
        </p>
      </div>

      <div class="cta-container">
        <a href="${loginUrl}" target="_blank" class="cta-btn">
          Sign In to Restaurant Admin Panel →
        </a>
      </div>

      <div class="features-section">
        <div class="features-title">What's Next for ${restaurantName}:</div>
        <div class="feature-item">✓ <strong>Digital Menu:</strong> Setup categories, dishes, modifiers, and high-resolution food images.</div>
        <div class="feature-item">✓ <strong>Tables & Smart QR:</strong> Generate high-resolution printable QR cards for your dining tables.</div>
        <div class="feature-item">✓ <strong>Kitchen Display (KDS):</strong> Monitor real-time incoming orders with automated audio notifications.</div>
        <div class="feature-item">✓ <strong>Live Table Billing:</strong> Settle bills with instant UPI, cash, and thermal receipt printing.</div>
      </div>
    </div>
    <div class="footer">
      <p style="margin: 0 0 6px 0;">From: ${smtpUser} · InfoRyse Technologies Ltd.</p>
      <p style="margin: 0;">Need assistance? Contact our 24/7 Priority Operations Desk at <a href="mailto:support@inforyse.com">support@inforyse.com</a>.</p>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Generates an executive broadcast / direct message email from Super Admin to Restaurant Owner.
 */
export function buildBroadcastEmailHtml({
  restaurantName,
  ownerName,
  subject,
  message,
  category = "Important Notice",
}: {
  restaurantName: string;
  ownerName: string;
  subject: string;
  message: string;
  category?: string;
}): string {
  const formattedMessage = message
    .split("\n\n")
    .map(
      (p) =>
        `<p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">${p.replace(/\n/g, "<br/>")}</p>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${subject}</title>
</head>
<body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0b111e;">
  <div style="max-width: 600px; margin: 40px auto; background: #ffffff; border-radius: 20px; overflow: hidden; box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.25); border: 1px solid #e2e8f0;">
    <div style="background: linear-gradient(135deg, #0b1736 0%, #1e293b 100%); padding: 36px 32px; color: #ffffff;">
      <div style="display: inline-block; background: rgba(255, 255, 255, 0.15); border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 9999px; padding: 3px 12px; font-size: 11px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; margin-bottom: 12px; color: #38bdf8;">
        ${category}
      </div>
      <h1 style="font-size: 22px; font-weight: 800; margin: 0 0 4px 0; color: #ffffff;">InfoRyse Super Administration</h1>
      <p style="font-size: 13px; color: #94a3b8; margin: 0;">Official communication for <strong>${restaurantName}</strong></p>
    </div>
    <div style="padding: 36px 32px;">
      <p style="font-size: 16px; font-weight: 700; color: #0f172a; margin-top: 0; margin-bottom: 16px;">
        Dear ${ownerName || "Restaurant Partner"},
      </p>
      
      <div style="background: #f8fafc; border-left: 4px solid #0284c7; padding: 14px 18px; border-radius: 8px; margin-bottom: 24px;">
        <h4 style="margin: 0; font-size: 15px; color: #0369a1; font-weight: 700;">${subject}</h4>
      </div>

      <div style="margin-bottom: 28px;">
        ${formattedMessage}
      </div>

      <div style="background: #f1f5f9; border-radius: 12px; padding: 16px; font-size: 12px; color: #64748b; line-height: 1.5;">
        This message was sent from ${smtpUser} directly by the InfoRyse Platform Super Administrator to the registered owner of <strong>${restaurantName}</strong>.
      </div>
    </div>
    <div style="background: #f8fafc; padding: 20px 32px; border-top: 1px solid #e2e8f0; text-align: center; font-size: 12px; color: #94a3b8;">
      © ${new Date().getFullYear()} InfoRyse Technologies Ltd. · Operations & Infrastructure
    </div>
  </div>
</body>
</html>`;
}

/**
 * Generates a verification code email for two-factor login.
 */
export function buildOtpEmailHtml({ code }: { code: string }): string {
  return `<!DOCTYPE html>
<html>
<body style="font-family: sans-serif; background-color: #f1f5f9; padding: 24px;">
  <div style="max-width: 480px; margin: 0 auto; background: #ffffff; border-radius: 16px; padding: 32px; border: 1px solid #e2e8f0; text-align: center;">
    <h2 style="color: #0f172a; margin-top: 0;">Your Verification Code</h2>
    <p style="color: #64748b; font-size: 14px;">Use the 6-digit code below to complete your administrative login:</p>
    <div style="font-size: 32px; font-weight: 800; letter-spacing: 0.2em; font-family: monospace; color: #1e3a8a; background: #e0f2fe; padding: 16px 24px; border-radius: 12px; display: inline-block; margin: 20px 0;">
      ${code}
    </div>
    <p style="color: #94a3b8; font-size: 12px; margin-bottom: 0;">This code expires in 5 minutes. Never share this code with anyone.</p>
  </div>
</body>
</html>`;
}

/**
 * Generates an executive password reset code email for Restaurant Owners & Staff.
 */
export function buildPasswordResetEmailHtml({ code, email }: { code: string; email?: string }): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Reset Your InfoRyse Password</title>
</head>
<body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0d1a14;">
  <div style="max-width: 520px; margin: 36px auto; background: #ffffff; border-radius: 24px; overflow: hidden; box-shadow: 0 20px 40px -10px rgba(0, 0, 0, 0.4); border: 1px solid #e2e8f0;">
    <div style="background: linear-gradient(135deg, #132A1E 0%, #1F4733 100%); padding: 32px 28px; text-align: center;">
      <div style="display: inline-block; width: 48px; height: 48px; border-radius: 14px; background: rgba(212, 169, 76, 0.15); border: 1px solid rgba(212, 169, 76, 0.3); margin-bottom: 12px; line-height: 48px; font-size: 22px;">
        🔐
      </div>
      <h1 style="color: #ffffff; font-size: 24px; font-weight: 800; margin: 0 0 6px 0; letter-spacing: -0.02em;">
        Info<span style="color: #D4A94C;">Ryse</span> Password Reset
      </h1>
      <p style="color: #a7f3d0; font-size: 13px; margin: 0;">Official security request for your restaurant partner account</p>
    </div>

    <div style="padding: 32px 28px; text-align: center;">
      <p style="font-size: 15px; color: #334155; margin: 0 0 8px 0;">
        We received a request to reset the password for <strong>${email || "your account"}</strong>.
      </p>
      <p style="font-size: 13px; color: #64748b; margin: 0 0 24px 0;">
        Enter the 6-digit verification code below to authorize setting a new password:
      </p>

      <div style="background: #f0fdf4; border: 2px dashed #10b981; border-radius: 16px; padding: 18px 24px; display: inline-block; margin-bottom: 24px;">
        <span style="font-family: monospace; font-size: 36px; font-weight: 800; letter-spacing: 0.3em; color: #065f46;">
          ${code}
        </span>
      </div>

      <div style="background: #f8fafc; border-radius: 12px; padding: 14px 18px; text-align: left; font-size: 12px; color: #64748b; line-height: 1.5; margin-bottom: 20px;">
        🔒 <strong>Security Warning:</strong> This code is valid for 15 minutes. If you did not request a password reset, you can safely ignore this email — your existing password remains unchanged.
      </div>
    </div>

    <div style="background: #f8fafc; padding: 16px 28px; border-top: 1px solid #e2e8f0; text-align: center; font-size: 11px; color: #94a3b8;">
      © ${new Date().getFullYear()} InfoRyse Technologies Ltd. · Secured Restaurant Operating System
    </div>
  </div>
</body>
</html>`;
}
