import { NextRequest, NextResponse } from "next/server";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hash, randomBytes } from "node:crypto";
import { Jobs, JobsError } from "@primitivesystems/sdk";
import type { Item } from "../../export-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const respond = (status: number, data: object = {}) =>
  NextResponse.json(data, { status, headers: privateHeaders });
const dir = resolve(
  /*turbopackIgnore: true*/ process.env.DEMO_DIR || ".receipts",
);
const purpose = "primitive-export-demo";
function local(req: NextRequest) {
  const host = req.headers.get("host") ?? "";
  const origin = req.headers.get("origin");
  return (
    /^127\.0\.0\.1:[0-9]{1,5}$/.test(host) &&
    !req.headers
      .get("x-forwarded-for")
      ?.split(",")
      .some((ip) => ip.trim() !== "127.0.0.1") &&
    ((req.method === "GET" && origin === null) || origin === "http://" + host)
  );
}
function database() {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(resolve(dir, "owners.sqlite"));
  db.exec(
    `PRAGMA busy_timeout=3000;
     CREATE TABLE IF NOT EXISTS exports (
       id TEXT PRIMARY KEY, owner TEXT NOT NULL, run TEXT UNIQUE, created INTEGER NOT NULL
     );
     CREATE TABLE IF NOT EXISTS submissions (
       id TEXT PRIMARY KEY REFERENCES exports(id) ON DELETE CASCADE,
       state TEXT NOT NULL CHECK(state IN ('first','uncertain','rejected'))
     )`,
  );
  // Rows from the November-only starter had no month column.
  if (
    !db
      .prepare("SELECT 1 FROM pragma_table_info('exports') WHERE name='month'")
      .get()
  )
    db.exec(
      "ALTER TABLE exports ADD COLUMN month TEXT NOT NULL DEFAULT '2026-11'",
    );
  return db;
}
function client() {
  // This example cannot read a cloud credential or send a request outside loopback.
  const port = Number(process.env.DEMO_WORKER_PORT || 4471);
  const apiKey = readFileSync(resolve(dir, "loopback-key"), "utf8");
  return new Jobs({
    baseUrl: "http://127.0.0.1:" + port,
    apiKey,
    retries: 0,
    timeoutMs: 5000,
  });
}
const owner = (req: NextRequest) => {
  const cookie = req.cookies.get(purpose)?.value;
  return cookie && /^[a-f0-9]{64}$/.test(cookie)
    ? hash("sha256", cookie)
    : null;
};
const exportRows = `SELECT id,run,created,month,
  EXISTS(SELECT 1 FROM submissions WHERE id=exports.id AND state='rejected') AS rejected
  FROM exports WHERE owner=?`;
function owned(db: DatabaseSync, id: string, user: string) {
  return db.prepare(exportRows + " AND id=?").get(user, id) as Item | undefined;
}
const rejected = (id: string) =>
  respond(422, { id, error: "Request rejected. Check the local demo input." });
// Each synthetic report has 4,107 bytes but a different expected digest.
const reports = new Map([
  [
    "2026-11",
    "a1e1d2a5788c23148cd3930e70b642c2d6afdb9bd4b43159907876879cd99ace",
  ],
  [
    "2026-12",
    "af83400041b18217f6180f7f7c886cc4188e27b63c2942a714d3cad61097e6a5",
  ],
]);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export async function POST(req: NextRequest) {
  if (!local(req)) return respond(403);
  const user = owner(req);
  if (!user) return respond(401);
  const params = req.nextUrl.searchParams;
  // Older pages use ?id= for November. Only ?new= accepts an explicit month.
  const ids = ["id", "new", "recover"].flatMap((key) => params.getAll(key));
  const [id] = ids;
  const month = params.get("month") ?? "2026-11";
  if (
    ids.length !== 1 ||
    !uuid.test(id) ||
    params.getAll("month").length !== (params.has("new") ? 1 : 0) ||
    !reports.has(month)
  )
    return respond(400);
  const recovery = params.has("recover");
  const db = database();
  try {
    // Save the approved month before contacting the worker. Recovery only
    // reads the original row, even if the picker in this tab has changed.
    const first =
      !recovery &&
      db
        .prepare(
          "INSERT OR IGNORE INTO exports (id,owner,created,month) VALUES(?,?,?,?)",
        )
        .run(id, user, Date.now(), month).changes;
    const row = owned(db, id, user);
    if (!row) return respond(404);
    if (!recovery && month !== row.month)
      return respond(409, {
        id,
        error: "This request already has a different month.",
      });
    if (row.run) return respond(200, { id, run: row.run });
    // Only a single, first attempt can settle rejection. An older row or
    // concurrent retry may already have reached the worker and lost its reply.
    const attempt = db
      .prepare(
        `INSERT INTO submissions (id,state) VALUES (?,?)
         ON CONFLICT(id) DO UPDATE SET state='uncertain' WHERE state!='rejected'`,
      )
      .run(id, first ? "first" : "uncertain");
    if (!attempt.changes) return rejected(id);
    const input = { accountId: "demo", month: row.month };
    const key = "report:" + hash("sha256", JSON.stringify([user, id, input]));
    let receipt;
    try {
      receipt = await client().runs.create("report", {
        input,
        idempotencyKey: key,
      });
    } catch (error) {
      // Another request may already have saved the receipt while we waited.
      const current = owned(db, id, user);
      if (!current) return respond(404);
      if (current.run) return respond(200, { id, run: current.run });
      // This fixture returns 422 before queueing. SDK retries are disabled.
      if (!(error instanceof JobsError) || error.status !== 422) throw error;
      const saved = db
        .prepare(
          "UPDATE submissions SET state='rejected' WHERE id=? AND state='first'",
        )
        .run(id);
      if (saved.changes) return rejected(id);
      return respond(409, {
        id,
        error:
          "The worker rejected this attempt. The original request is still unconfirmed.",
      });
    }
    if (!/^run_[a-f0-9]{32}$/.test(receipt.id)) throw Error("Invalid run ID");
    const saved = db
      .prepare(
        "UPDATE exports SET run=? WHERE id=? AND owner=? AND (run IS NULL OR run=?)",
      )
      .run(receipt.id, id, user, receipt.id);
    if (!saved.changes) return respond(409);
    return respond(202, { id, run: receipt.id });
  } catch {
    return respond(503, {
      id,
      error:
        "No confirmed response. Start the local fixture and recover this request.",
    });
  } finally {
    db.close();
  }
}
export async function GET(req: NextRequest) {
  if (!local(req)) return respond(403);
  const user = owner(req);
  const params = req.nextUrl.searchParams;
  const id = params.get("id");
  const before = params.get("before");
  const receipt = params.has("receipt");
  if (
    receipt &&
    (params.getAll("id").length !== 1 ||
      params.getAll("receipt").length !== 1 ||
      params.get("receipt") !== "1" ||
      params.has("file"))
  )
    return respond(404);
  if (before !== null && (!user || id !== null || !uuid.test(before)))
    return respond(404);
  if (!user) {
    if (id !== null) return respond(404);
    const res = respond(200, { exports: [] });
    res.cookies.set(purpose, randomBytes(32).toString("hex"), {
      httpOnly: true,
      sameSite: "strict",
      path: "/",
      maxAge: 86400,
    });
    return res;
  }
  const db = database();
  try {
    if (id === null) {
      // Use the last visible request as a boundary. New exports in another
      // tab must not shift the next page. Timestamps alone can tie.
      const edge = before
        ? db
            .prepare("SELECT created,rowid FROM exports WHERE owner=? AND id=?")
            .get(user, before)
        : null;
      if (before && !edge) return respond(404);
      const filter = edge ? " AND (created,rowid) < (?,?)" : "";
      const rows = db
        .prepare(
          exportRows + filter + " ORDER BY created DESC, rowid DESC LIMIT 11",
        )
        .all(user, ...(edge ? [edge.created, edge.rowid] : []));
      return respond(200, {
        exports: rows.slice(0, 10),
        older: rows.length > 10 ? rows[9].id : undefined,
      });
    }
    if (!uuid.test(id)) return respond(404);
    const row = owned(db, id, user);
    if (!row) return respond(404);
    // A saved request can outlive the tab, the worker and its place in the list.
    if (receipt) return respond(200, { exports: [row] });
    if (!row.run) {
      if (row.rejected) return rejected(id);
      return respond(409, { error: "Recover the original request." });
    }
    const jobs = client();
    const run = await jobs.runs.get(row.run);
    if (run.id !== row.run || run.job !== "report") return respond(502);
    if (!req.nextUrl.searchParams.has("file"))
      return respond(200, { status: run.status, run: run.id });
    if (run.status !== "succeeded") return respond(409);
    const artifactId = (run.output as { artifactId?: unknown } | null)
      ?.artifactId;
    if (
      typeof artifactId !== "string" ||
      !/^art_[a-f0-9]{32}$/.test(artifactId) ||
      !Array.isArray(run.artifacts)
    )
      return respond(502, {
        error: "Missing or invalid result. Restart the updated demo worker.",
      });
    const missing = () => respond(410, { error: "Report missing or expired." });
    const files = run.artifacts.filter((f) => f?.id === artifactId);
    if (!files.length) return missing();
    const file = files[0];
    const digest = reports.get(row.month);
    if (
      files.length !== 1 ||
      file.name !== "report.csv" ||
      file.contentType !== "text/csv" ||
      file.size !== 4107 ||
      !digest ||
      file.digest !== digest
    )
      return respond(502);
    // The local fixture retains its single file until manual cleanup.
    if (file.expiresAt !== undefined && typeof file.expiresAt !== "string")
      return respond(502);
    const expiry =
      file.expiresAt === undefined ? Infinity : Date.parse(file.expiresAt);
    if (Number.isNaN(expiry)) return respond(502);
    if (expiry <= Date.now()) return missing();
    const bytes = await jobs.artifacts.downloadVerified(file);
    if (owned(db, id, user)?.run !== row.run) return respond(404);
    if (expiry <= Date.now()) return missing();
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...privateHeaders,
        "Content-Type": "text/csv",
        "Content-Disposition": 'attachment; filename="report.csv"',
      },
    });
  } catch {
    return respond(502, {
      error: "Could not verify the run or file. No bytes were served.",
    });
  } finally {
    db.close();
  }
}
