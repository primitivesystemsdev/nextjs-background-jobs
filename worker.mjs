// A disposable HTTP fixture on loopback. It implements three SDK operations.
// The fixture computes the actual TypeScript job and can lose one HTTP response.
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { hash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { once } from "node:events";
import job from "./jobs/report.ts";

const dir = resolve(process.env.DEMO_DIR || ".receipts");
mkdirSync(dir, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(resolve(dir, "worker.sqlite"));
db.exec(
  "CREATE TABLE IF NOT EXISTS receipts (key TEXT PRIMARY KEY, run TEXT UNIQUE, file TEXT UNIQUE, bytes BLOB, digest TEXT, status TEXT NOT NULL DEFAULT 'queued', writes INTEGER NOT NULL DEFAULT 0)",
);
// A queued row saved by the original starter always meant November.
if (
  !db
    .prepare("SELECT 1 FROM pragma_table_info('receipts') WHERE name='month'")
    .get()
)
  db.exec(
    "ALTER TABLE receipts ADD COLUMN month TEXT NOT NULL DEFAULT '2026-11'",
  );
const auth = randomBytes(32).toString("hex");
const port = Number(process.env.DEMO_WORKER_PORT || 4471);
const uid = (what) => what + "_" + randomBytes(16).toString("hex");
const trial = async (file, month) => {
  const input = job.input.parse({ accountId: "demo", month });
  let csv = "";
  const output = await job.run(input, {
    attempt: 1,
    signal: new AbortController().signal,
    log() {},
    async progress() {},
    artifacts: {
      async put(name, chunks, type) {
        if (name !== "report.csv" || type !== "text/csv")
          throw Error("Unexpected report format");
        for await (const chunk of chunks) csv += chunk;
        return { id: file };
      },
    },
  });
  if (output?.artifactId !== file) throw Error("Unexpected report file");
  return Buffer.from(csv);
};
// The queue and the promoted file share one row. A restart can recompute
// unfinished work, but only one conditional update can promote the result.
async function finish(run) {
  try {
    const { file, month } = db
      .prepare("SELECT file,month FROM receipts WHERE run=?")
      .get(run);
    const csv = await trial(file, month);
    db.prepare(
      "UPDATE receipts SET bytes=?, digest=?, status='succeeded', writes=writes+1 WHERE run=? AND status='queued'",
    ).run(csv, hash("sha256", csv), run);
  } catch {
    db.prepare(
      "UPDATE receipts SET status='failed' WHERE run=? AND status='queued'",
    ).run(run);
  }
}
function schedule(run) {
  // Leave enough time to see the queued state in the local app.
  if (process.env.DEMO_PAUSED !== "1") setTimeout(() => finish(run), 1500);
}
const http = createServer(async (req, res) => {
  const reply = (code, data) =>
    res
      .writeHead(code, {
        "content-type": "application/json",
        "cache-control": "no-store",
      })
      .end(JSON.stringify(data));
  if (req.headers.authorization !== "Bearer " + auth)
    return reply(401, { error: "Unauthorized" });
  try {
    if (req.method === "POST" && req.url === "/v1/jobs/report/runs") {
      const key = req.headers["idempotency-key"];
      if (!/^report:[a-f0-9]{64}$/.test(key))
        return reply(422, { error: "Invalid key" });
      let body = "";
      for await (const b of req) {
        body += b;
        if (body.length > 1024) return reply(413, {});
      }
      const input = JSON.parse(body).input;
      if (
        (input?.month !== "2026-11" && input?.month !== "2026-12") ||
        JSON.stringify(input) !==
          JSON.stringify({ accountId: "demo", month: input.month })
      )
        return reply(422, { error: "Synthetic report only" });
      const { changes } = db
        .prepare(
          "INSERT OR IGNORE INTO receipts(key,run,file,month) VALUES(?,?,?,?)",
        )
        .run(key, uid("run"), uid("art"), input.month);
      const item = db
        .prepare("SELECT run,status,month FROM receipts WHERE key=?")
        .get(key);
      if (item.month !== input.month)
        return reply(409, { error: "Different report month" });
      if (changes) schedule(item.run);
      if (changes && process.env.DEMO_DROP_FIRST === "1") {
        req.socket.destroy();
        return;
      }
      return reply(202, { id: item.run, status: item.status });
    }
    const run = req.url.match(/^\/v1\/runs\/(run_[0-9a-f]{32})$/)?.[1];
    const file = req.url.match(
      /^\/v1\/artifacts\/(art_[0-9a-f]{32})\/download$/,
    )?.[1];
    if (req.method === "GET" && run) {
      const row = db.prepare("SELECT * FROM receipts WHERE run=?").get(run);
      if (row && row.status !== "succeeded")
        return reply(200, {
          id: run,
          job: "report",
          status: row.status,
          artifacts: [],
        });
      if (row)
        return reply(200, {
          id: row.run,
          job: "report",
          status: "succeeded",
          output: { artifactId: row.file },
          artifacts: [
            {
              id: row.file,
              name: "report.csv",
              size: row.bytes.length,
              digest: row.digest,
              contentType: "text/csv",
            },
          ],
        });
    }
    if (req.method === "GET" && file) {
      const row = db
        .prepare(
          "SELECT bytes FROM receipts WHERE file=? AND status='succeeded'",
        )
        .get(file);
      if (row)
        return res
          .writeHead(200, {
            "content-type": "text/csv",
            "cache-control": "no-store",
          })
          .end(row.bytes);
    }
    return reply(404, { error: "Unknown fixture request" });
  } catch {
    return reply(400, { error: "Invalid fixture request" });
  }
});
http.listen(port, "127.0.0.1");
await once(http, "listening");
for (const { run } of db
  .prepare("SELECT run FROM receipts WHERE status='queued'")
  .all())
  schedule(run);
// A second launch on a busy port must not invalidate the running demo's key.
writeFileSync(resolve(dir, "loopback-key"), auth, { mode: 0o600 });
console.log("Local report fixture listening on 127.0.0.1:" + port);
