import { z } from "zod";
import { checkSharedRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const Coordinates = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) });
function clientIp(request: Request) {
  return request.headers.get("x-real-ip")?.trim() || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

export async function POST(request: Request) {
  try {
    const { latitude, longitude } = Coordinates.parse(await request.json());
    const ip = clientIp(request);
    const [ipLimit, serviceLimit] = await Promise.all([
      checkSharedRateLimit(`reverse-geocode:ip:${ip}`, 8, 60 * 60_000),
      // Respect the free Nominatim service's low-volume usage expectations.
      checkSharedRateLimit("reverse-geocode:nominatim-global", 1, 1100),
    ]);
    if (!ipLimit.allowed) return Response.json({ error: "Address lookup limit reached. Please enter your address manually." }, { status: 429 });
    if (!serviceLimit.allowed) return Response.json({ error: "Address lookup is busy. Wait a moment and tap Use my current location again." }, { status: 429 });

    const url = new URL("https://nominatim.openstreetmap.org/reverse");
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("lat", String(latitude));
    url.searchParams.set("lon", String(longitude));
    url.searchParams.set("zoom", "18");
    url.searchParams.set("addressdetails", "1");
    const response = await fetch(url, {
      headers: { "User-Agent": "InfoRyseRestaurantOrdering/1.0 (support@inforyse.com)", "Accept-Language": "en-IN,en;q=0.9" },
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error(`Geocoding provider returned ${response.status}`);
    const result = await response.json() as { display_name?: string };
    const address = result.display_name?.trim();
    if (!address) return Response.json({ error: "No street address was found near this pin. Please enter your address manually." }, { status: 404 });
    return Response.json({ address }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: "Invalid location coordinates." }, { status: 400 });
    console.error("[reverse-geocode] Address lookup failed", error);
    return Response.json({ error: "Could not look up the address. Keep the GPS pin and enter your address manually." }, { status: 502 });
  }
}
