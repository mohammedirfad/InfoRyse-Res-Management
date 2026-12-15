import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { db } from "./db";

const SESSION_COOKIE = "inforyse_session";
const configuredSecret = process.env.SESSION_SECRET;
if (process.env.NODE_ENV === "production" && (!configuredSecret || configuredSecret.length < 32)) {
  throw new Error("SESSION_SECRET must be configured with at least 32 characters in production.");
}
const secret = new TextEncoder().encode(configuredSecret || "dev-only-insecure-session-secret");

export type SessionPayload = {
  userId: string;
  role: "SUPER_ADMIN" | "OWNER" | "STAFF" | "KITCHEN";
  restaurantId: string | null;
};

const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 12;
const KITCHEN_SESSION_TTL_SECONDS = 60 * 60 * 24;

export async function hashPassword(plain: string) {
  return bcrypt.hash(plain, 12);
}

export async function verifyPassword(plain: string, hash: string) {
  return bcrypt.compare(plain, hash);
}

// --- Session cookie (HTTP-only, signed JWT) ---------------------------------

export async function createSession(payload: SessionPayload) {
  let ttlSeconds = payload.role === "KITCHEN" ? KITCHEN_SESSION_TTL_SECONDS : DEFAULT_SESSION_TTL_SECONDS;
  if (payload.role === "OWNER" || payload.role === "STAFF") {
    const user = await db.user.findUnique({ where: { id: payload.userId }, select: { sessionTimeoutMinutes: true } });
    const configuredMinutes = user?.sessionTimeoutMinutes ?? 720;
    if ([15, 30, 60, 240, 720].includes(configuredMinutes)) ttlSeconds = configuredMinutes * 60;
  }
  const token = await new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(secret);

  cookies().set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: ttlSeconds,
  });
}

export async function getSession(): Promise<SessionPayload | null> {
  const token = cookies().get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret);
    return payload as unknown as SessionPayload;
  } catch {
    return null; // expired or tampered — treat as logged out
  }
}

export function clearSession() {
  cookies().delete(SESSION_COOKIE);
}

// --- Email OTP (free, self-hosted — no paid SMS/auth SaaS) ------------------

function generateOtp() {
  return String(Math.floor(100000 + Math.random() * 900000)); // 6 digits
}

export async function issueOtp(userId: string, purpose: string, userEmail?: string, emailContent?: (code: string) => import("@/lib/email").OtpEmailContent) {
  const code = generateOtp();
  const codeHash = await bcrypt.hash(code, 10);
  const isPasswordReset = purpose === "PASSWORD_RESET";
  const ttlMs = isPasswordReset ? 15 * 60 * 1000 : 5 * 60 * 1000;

  const otpRecord = await db.otpCode.create({
    data: {
      userId,
      codeHash,
      purpose,
      expiresAt: new Date(Date.now() + ttlMs),
    },
  });

  if (userEmail) {
    const { sendEmail, buildOtpEmailHtml, buildPasswordResetEmailHtml } = await import("@/lib/email");
    let result: { success: boolean; error?: string };
    try {
      const customEmail = emailContent?.(code);
      result = customEmail
        ? await sendEmail({ to: userEmail, ...customEmail })
        : isPasswordReset
        ? await sendEmail({
          to: userEmail,
          subject: `Your InfoRyse Password Reset Code: ${code}`,
          html: buildPasswordResetEmailHtml({ code, email: userEmail }),
          text: `Your InfoRyse password reset code is: ${code}. It expires in 15 minutes.`,
        })
        : await sendEmail({
          to: userEmail,
          subject: `Your InfoRyse Verification Code: ${code}`,
          html: buildOtpEmailHtml({ code }),
          text: `Your InfoRyse verification code is: ${code}. It expires in 5 minutes.`,
        });
    } catch (error) {
      console.error("[Auth:OTP Email]", error);
      result = { success: false, error: error instanceof Error ? error.message : "Email delivery failed." };
    }
    if (!result.success) {
      await db.otpCode.delete({ where: { id: otpRecord.id } });
      throw new Error(result.error || "Email delivery was not confirmed.");
    }
  }

  return code;
}

export async function verifyOtp(userId: string, purpose: string, submitted: string) {
  const record = await db.otpCode.findFirst({
    where: { userId, purpose, consumedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });
  if (!record) return false;
  const ok = await bcrypt.compare(submitted, record.codeHash);
  if (!ok) return false;
  await db.otpCode.update({ where: { id: record.id }, data: { consumedAt: new Date() } });
  return true;
}
