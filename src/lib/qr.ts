import { nanoid } from "nanoid";
import QRCode from "qrcode";
import { getPublicAppUrl } from "@/lib/appUrl";


/** One of these per table. Random, immutable, never guessable, decoupled from table label. */
export function generateQrToken() {
  return nanoid(21);
}

export function buildCustomerMenuUrl(slug: string, qrToken: string) {
  // Route is /r/[slug]/[qrToken] — no /t/ segment
  return `${getPublicAppUrl()}/r/${slug}/${qrToken}`;
}

/** One public ordering QR per restaurant, independent of any table session. */
export function buildDeliveryMenuUrl(slug: string) {
  return `${getPublicAppUrl()}/r/${slug}/delivery`;
}

/** Returns a PNG data URL, ready to <img src=...> or embed in a printable sheet. */
export async function generateQrPngDataUrl(slug: string, qrToken: string) {
  const url = buildCustomerMenuUrl(slug, qrToken);
  return QRCode.toDataURL(url, { errorCorrectionLevel: "M", margin: 2, width: 512 });
}

/** SVG string version — better for crisp print output. */
export async function generateQrSvg(slug: string, qrToken: string) {
  const url = buildCustomerMenuUrl(slug, qrToken);
  return QRCode.toString(url, { type: "svg", errorCorrectionLevel: "M", margin: 2 });
}
