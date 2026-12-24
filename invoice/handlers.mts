import { hash } from "node:crypto";
import { resolve } from "node:path";

// Use an immutable snapshot that the current session may still access.
// Return null if the snapshot is missing or the caller has lost access.
type Lookup = (request: Request, id: string) => Promise<{
  owner: string;
  cents: readonly number[];
} | null>;

function client(): typeof import("../invoice-worker/first-job/client.mjs") {
  // Load the generated module from disk. Its worker is relative to the module,
  // not to a Next.js server chunk. Start Next in the app root.
  const { createRequire } = process.getBuiltinModule("node:module");
  return createRequire(resolve("package.json"))("./invoice-worker/first-job/client.mjs");
}

function reply(status: number, value: object = {}, location?: string) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (location) headers.set("Location", location);
  return Response.json(value, { status, headers });
}

// POST and GET must use the same serialization, including the order of the amounts.
function inputFor(amounts: readonly number[]) {
  if (!Array.isArray(amounts) || !amounts.length) return null;
  for (const n of amounts) {
    if (!Number.isInteger(n) || n < 0 || n > 2_147_483_647) return null;
  }
  const bytes = Buffer.from(JSON.stringify(amounts));
  return bytes.length <= 256 * 1024 ? bytes : null;
}

export function invoiceHandlers(lookup: Lookup) {
  async function handle(request: Request) {
    const url = new URL(request.url);
    const [id, ...extra] = url.searchParams.getAll("id");
    if (!id || extra.length || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return reply(400);
    const current = await lookup(request, id);
    if (!current || typeof current.owner !== "string" || !current.owner.trim()) return reply(404);

    // Retries use the same owner and snapshot ID, even if the previous reply was lost.
    const owner = current.owner;
    const key = hash("sha256", JSON.stringify([owner, id]));
    let queue: ReturnType<typeof client>;
    try {
      queue = client();
    } catch {
      return reply(503, { error: "worker_unavailable" });
    }
    if (typeof queue.readJobStatusChecked !== "function" || typeof queue.requestJobChecked !== "function") {
      return reply(503, { error: "checked_client_required" });
    }
    const input = inputFor(current.cents);
    if (!input) return reply(422);
    const submit = request.method === "POST";
    if (submit) {
      // Next may supply an empty stream even on a bodyless POST.
      const reader = request.body?.getReader();
      if (reader && !(await reader.read()).done) {
        void reader.cancel().catch(() => {});
        return reply(400);
      }
    }

    // A lookup by ID alone can return an older invoice after a lost POST reply.
    const read = submit
      ? await queue.requestJobChecked(key, input)
      : await queue.readJobStatusChecked(key, input);
    if (!read.ok) {
      if (read.outcome === "conflict") return reply(409, { error: "id_conflict" });
      return reply(503, { error: submit ? "save_unknown" : "status_unavailable" });
    }
    if (submit) {
      const { status } = read.receipt;
      return reply(status === "pending" ? 202 : 200, { status }, url.pathname + "?id=" + id);
    }
    if (read.receipt.status === "pending") return reply(202, { status: "pending" });
    const result = await queue.readJobResult(read.receipt);
    if (!result.ok) return reply(503, { error: "result_unavailable" });
    const { value } = result;
    if (!value || typeof value !== "object" ||
        !("count" in value) || value.count !== current.cents.length ||
        !("total" in value) || typeof value.total !== "number" ||
        !Number.isSafeInteger(value.total) || value.total < 0) return reply(502);
    const latest = await lookup(request, id);
    if (latest?.owner !== owner) return reply(404);
    if (!inputFor(latest.cents)?.equals(input)) return reply(409, { error: "snapshot_changed" });
    return reply(200, { count: value.count, total: value.total });
  }

  return { GET: handle, POST: handle };
}
