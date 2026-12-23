import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Call currentOwner for every request, including polls and retries.
// Only your server's session code can supply this value.
export function invoiceRoute(currentOwner: () => Promise<string | null | undefined>) {
  return async function handle(request: Request): Promise<Response> {
    try {
      const owner = await currentOwner();
      if (typeof owner !== "string" || !owner.trim()) {
        return Response.json({ error: "unauthenticated" }, {
          status: 401, headers: { "Cache-Control": "no-store" },
        });
      }

      // Load from disk so the client can find its worker beside it after a Next.js build.
      const url = pathToFileURL(resolve("invoice-worker/route.mjs"));
      const { handleInvoiceRequest } = await import(
        /* webpackIgnore: true */ /* turbopackIgnore: true */ url.href
      );
      return await handleInvoiceRequest(request, owner);
    } catch {
      return Response.json({ error: "unavailable" }, {
        status: 503, headers: { "Cache-Control": "no-store" },
      });
    }
  };
}
