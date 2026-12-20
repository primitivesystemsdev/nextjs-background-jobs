import { NextRequest, NextResponse } from "next/server";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hash, randomBytes } from "node:crypto";
import { Jobs } from "@primitivesystems/sdk";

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
    "PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS exports (id TEXT PRIMARY KEY, owner TEXT NOT NULL, run TEXT UNIQUE, created INTEGER NOT NULL)",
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
function owned(db: DatabaseSync, id: string, user: string) {
  return db
    .prepare("SELECT run FROM exports WHERE id=? AND owner=?")
    .get(id, user) as { run: string | null } | undefined;
}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export async function POST(req: NextRequest) {
  if (!local(req)) return respond(403);
  const user = owner(req);
  if (!user) return respond(401);
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!uuid.test(id)) return respond(400);
  const db = database();
  try {
    // Persist the owner and logical request before contacting the worker. This
    // single fixed input is part of the key; a real app must also store it.
    db.prepare(
      "INSERT OR IGNORE INTO exports (id,owner,created) VALUES(?,?,?)",
    ).run(id, user, Date.now());
    const row = owned(db, id, user);
    if (!row) return respond(404);
    if (row.run) return respond(200, { id, run: row.run });
    const input = { accountId: "demo", month: "2026-11" };
    const key = "report:" + hash("sha256", JSON.stringify([user, id, input]));
    const receipt = await client().runs.create("report", {
      input,
      idempotencyKey: key,
    });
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
  const id = req.nextUrl.searchParams.get("id");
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
    if (id === null)
      return respond(200, {
        exports: db
          .prepare(
            "SELECT id,run,created FROM exports WHERE owner=? ORDER BY created DESC, rowid DESC LIMIT 10",
          )
          .all(user),
      });
    if (!uuid.test(id)) return respond(404);
    const row = owned(db, id, user);
    if (!row) return respond(404);
    if (!row.run)
      return respond(409, { error: "Recover the original request." });
    const jobs = client();
    const run = await jobs.runs.get(row.run);
    if (run.id !== row.run || run.job !== "report") return respond(502);
    if (!req.nextUrl.searchParams.has("file"))
      return respond(200, { status: run.status, run: run.id });
    const files =
      run.artifacts?.filter(
        (f) => f.name === "report.csv" && f.contentType === "text/csv",
      ) ?? [];
    if (
      run.status !== "succeeded" ||
      files.length !== 1 ||
      files[0].size > 52428800
    )
      return respond(409);
    const bytes = await jobs.artifacts.downloadVerified(files[0]);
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
