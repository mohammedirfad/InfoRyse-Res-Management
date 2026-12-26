import { describe, expect, it } from "vitest";
import { databaseUnavailableResponse } from "@/lib/databaseErrors";

describe("databaseUnavailableResponse", () => {
  it("returns a retryable 503 for Prisma pool exhaustion", async () => {
    const response = databaseUnavailableResponse({ code: "P2024", message: "Timed out fetching a new connection from the connection pool" }, "test");
    expect(response?.status).toBe(503);
    expect(response?.headers.get("Retry-After")).toBe("2");
    await expect(response?.json()).resolves.toMatchObject({ code: "DATABASE_BUSY", retryable: true });
  });

  it("recognizes Supabase max-client errors nested in Prisma metadata", async () => {
    const response = databaseUnavailableResponse({
      message: "Database request failed",
      cause: { meta: { message: "FATAL: (EMAXCONN) max client connections reached, limit: 200" } },
    });
    expect(response?.status).toBe(503);
    await expect(response?.json()).resolves.toMatchObject({ code: "DATABASE_BUSY" });
  });

  it("leaves non-capacity errors to their normal handler", () => {
    expect(databaseUnavailableResponse({ code: "P2002", message: "Unique constraint failed" })).toBeNull();
  });
});
