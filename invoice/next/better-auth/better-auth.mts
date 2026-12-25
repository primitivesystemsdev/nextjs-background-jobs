import { invoiceEvents } from "../events.mts";

// Matches auth.api.getSession. Both flags are always set, so each lookup reads
// the database and never extends the session.
type GetSession = (params: {
  headers: Headers;
  query: { disableCookieCache: true; disableRefresh: true };
}) => Promise<{ user: { id: string } } | null>;

// const handle = betterAuthInvoice("https://app.test", params => auth.api.getSession(params));
// export const GET = handle;
// export const POST = handle;
export function betterAuthInvoice(origin: string, getSession: GetSession) {
  checkOrigin(origin);
  if (typeof getSession !== "function") throw new TypeError("getSession must be a function");

  return async function handle(request: Request): Promise<Response> {
    // Compare with configuration only. Host and request.url can be forged or rewritten.
    const sent = request.headers.get("origin");
    const allowed = sent === origin || (sent === null && request.method === "GET");
    if (!allowed) {
      return Response.json({ error: "forbidden" }, {
        status: 403, headers: { "Cache-Control": "no-store" },
      });
    }

    // invoiceEvents calls this on every read. Only the user ID leaves it as the owner.
    const route = invoiceEvents(async () => {
      const session = await getSession({
        headers: request.headers,
        query: { disableCookieCache: true, disableRefresh: true },
      });
      return session?.user.id;
    });
    return route(request);
  };
}

function checkOrigin(origin: string): void {
  const url = new URL(origin); // Throws if missing or malformed.
  const loopback = url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  const secure = url.protocol === "https:" || (url.protocol === "http:" && loopback);
  // The equality rejects paths, trailing slashes, credentials, default ports and uppercase.
  if (!secure || url.origin !== origin || origin.includes("*")) {
    throw new TypeError("origin must be exact, like https://app.test (HTTP only on 127.0.0.1 or [::1])");
  }
}
