function databaseFailureDetails(error: unknown) {
  const pending: unknown[] = [error];
  const seen = new Set<unknown>();
  let message = "";
  let code = "";
  while (pending.length && seen.size < 12) {
    const value = pending.shift();
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    const record = value as Record<string, unknown>;
    if (typeof record.message === "string") message += ` ${record.message}`;
    if (typeof record.code === "string") code ||= record.code;
    for (const key of ["cause", "meta", "originalError"]) {
      if (record[key] && typeof record[key] === "object") pending.push(record[key]);
    }
  }
  return { code, message: message.toLowerCase() };
}

/** Maps transient pool/connection exhaustion to a safe, retryable API error. */
export function databaseUnavailableResponse(error: unknown, context = "request") {
  const { code, message } = databaseFailureDetails(error);
  const saturated = code === "P2024" || code === "P1001" || code === "P1002" || code === "P1017"
    || /emaxconn|max client connections|connection limit|too many clients|can't reach database|connection pool.*(timeout|exhaust)/.test(message);
  if (!saturated) return null;
  console.error(`[database:${context}:busy]`, error);
  return Response.json(
    {
      error: "The service is busy right now. Check the latest order or bill status, then try again in a few seconds.",
      code: "DATABASE_BUSY",
      retryable: true,
    },
    { status: 503, headers: { "Retry-After": "2", "Cache-Control": "no-store" } },
  );
}
