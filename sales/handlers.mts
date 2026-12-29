import { hash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Adapt the approved fields, serialization and visible result together.
type Snapshot = { owner: string; batches: number };

function inputFor({ batches }: Snapshot) {
  if (!Number.isInteger(batches) || batches < 1 || batches > 200) {
    throw new Error("Expected 1 to 200 batches.");
  }
  return Buffer.from(JSON.stringify({ batches }) + "\n");
}

function selectResult(value: unknown) {
  if (!value || typeof value !== "object" || !("totalCents" in value) ||
      typeof value.totalCents !== "number" || !Number.isSafeInteger(value.totalCents) ||
      value.totalCents < 0) throw new Error("Invalid sales total.");
  return { totalCents: value.totalCents };
}

type Lookup = (request: Request, id: string, action: "save" | "read") => Promise<Snapshot | null>;
const validId = /^[a-z0-9][a-z0-9-]{0,63}$/;

// Server only. Use the same immutable record for submission and work-checked.
export function salesRecord(id: string, record: Snapshot) {
  const { owner } = record;
  if (typeof id !== "string" || !validId.test(id) || typeof owner !== "string" || !owner.trim()) {
    throw new Error("Expected an approved sales snapshot.");
  }
  return {
    key: hash("sha256", JSON.stringify([owner, id])),
    input: inputFor(record),
  };
}

type SalesSession = { user: { id: string } | null; organizationId?: string | undefined };
type Scope = { organizationId: string; userId: string; id: string };

// The app checks current membership, report access and (on save) CSRF and approval.
// Return the actual immutable record or null. A session alone grants no access.
export function organizationSalesLookup(
  session: () => Promise<SalesSession>,
  findApproved: (request: Request, scope: Scope, action: "save" | "read") =>
    Promise<(Scope & { batches: number }) | null>,
): Lookup {
  return async (request, id, action) => {
    const { user, organizationId } = await session();
    const userId = user?.id;
    if (!userId?.trim() || !organizationId?.trim()) return null;
    const record = await findApproved(request, { organizationId, userId, id }, action);
    if (!record || record.organizationId !== organizationId ||
        record.userId !== userId || record.id !== id) return null;
    return { owner: JSON.stringify([organizationId, userId]), batches: record.batches };
  };
}

export function salesRoute(lookup: Lookup) {
  return async function handle(request: Request) {
    const headers = { "Cache-Control": "private, no-store" };
    const [id, ...other] = new URL(request.url).searchParams.getAll("id");
    if (!id || other.length || !validId.test(id)) {
      return Response.json({ status: "invalid_id" }, { status: 400, headers });
    }
    try {
      // The generated route needs its worker beside it after a Next.js build.
      const url = pathToFileURL(resolve("first-job-sales/route.mjs"));
      const { createJobHandler }: typeof import("../first-job-sales/route.mjs") = await import(
        /* webpackIgnore: true */ /* turbopackIgnore: true */ url.href
      );
      return await createJobHandler({
        async lookup(req, action) {
          const record = await lookup(req, id, action);
          return record ? salesRecord(id, record) : null;
        },
        selectResult,
      })(request);
    } catch {
      return Response.json({ status: "unknown" }, { status: 503, headers });
    }
  };
}
