import assert from "node:assert/strict";
import { hash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { NextRequest } from "next/server.js";
import job from "./jobs/report.ts";

test("serve only the returned report for the requesting owner", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "export-reader-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  process.env.DEMO_DIR = dir;
  process.env.DEMO_WORKER_PORT = "4471";
  await writeFile(join(dir, "loopback-key"), "synthetic");

  // Node loads the unbundled route. Next normally resolves this extension.
  const hooks = registerHooks({
    resolve(name, context, next) {
      return next(name === "next/server" ? "next/server.js" : name, context);
    },
  });
  const { GET, POST } = await import("./app/api/exports/route.ts");
  hooks.deregister();
  const id = "art_" + "2".repeat(32);
  let csv = "";
  const output = await job.run(
    job.input.parse({ accountId: "demo", month: "2026-11" }),
    {
      signal: new AbortController().signal,
      log() {},
      async progress() {},
      artifacts: {
        async put(name, data, type) {
          assert.deepEqual([name, type], ["report.csv", "text/csv"]);
          for await (const chunk of data) csv += chunk;
          return { id };
        },
      },
    },
  );
  const report = {
    id,
    name: "report.csv",
    contentType: "text/csv",
    size: Buffer.byteLength(csv),
    digest: hash("sha256", csv),
  };
  const other = { ...report, id: "art_" + "1".repeat(32), name: "other.csv" };
  const run = {
    id: "run_" + "3".repeat(32),
    job: "report",
    status: "succeeded",
    output,
    artifacts: [other, report],
  };
  let snapshot = run,
    body = csv,
    onDownload;
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    requests.push(path);
    if (path === "/v1/jobs/report/runs") return Response.json({ id: run.id });
    if (path === "/v1/runs/" + run.id) return Response.json(snapshot);
    onDownload?.();
    return new Response(body);
  });
  const host = "127.0.0.1:4470";
  const origin = "http://" + host;
  const url = origin + "/api/exports?id=" + randomUUID() + "&file=1";
  const request = (who = "a", method = "GET") =>
    new NextRequest(url, {
      method,
      headers: {
        host,
        origin,
        cookie: "primitive-export-demo=" + who.repeat(64),
      },
    });
  assert.equal((await POST(request("a", "POST"))).status, 202);
  requests.length = 0;
  assert.equal((await GET(request("b"))).status, 404);
  assert.equal(requests.length, 0);
  const result = await GET(request());
  assert.equal(result.status, 200);
  assert.equal(await result.text(), csv);
  assert.equal(requests.at(-1), "/v1/artifacts/" + id + "/download");
  for (const [change, status] of [
    [{ status: "queued" }, 409],
    [{ output: { artifactId: other.id } }, 502],
    [{ output: undefined }, 502],
    [{ output: { artifactId: 2 } }, 502],
    [{ artifacts: {} }, 502],
    [{ output: { artifactId: "art_" + "9".repeat(32) } }, 410],
    [{ artifacts: [report, report] }, 502],
    [{ artifacts: [{ ...report, size: report.size - 1 }] }, 502],
    [{ artifacts: [{ ...report, contentType: "text/plain" }] }, 502],
    [{ artifacts: [other] }, 410],
    [{ artifacts: [{ ...report, expiresAt: "2000-01-01T00:00:00Z" }] }, 410],
    [{ artifacts: [{ ...report, expiresAt: "invalid" }] }, 502],
    [{ artifacts: [{ ...report, digest: "0".repeat(64) }] }, 502],
  ]) {
    snapshot = { ...run, ...change };
    requests.length = 0;
    assert.equal((await GET(request())).status, status);
    assert.deepEqual(requests, ["/v1/runs/" + run.id]);
  }
  // A prior attempt may have put another file with exactly the same name.
  snapshot = { ...run, artifacts: [{ ...report, id: other.id }, report] };
  assert.equal((await GET(request())).status, 200);
  assert.equal(requests.at(-1), "/v1/artifacts/" + id + "/download");

  snapshot = run;
  body = "x".repeat(csv.length);
  assert.equal((await GET(request())).status, 502);

  body = csv;
  const expiresAt = "2099-01-01T00:00:00Z";
  snapshot = { ...run, artifacts: [{ ...report, expiresAt }] };
  onDownload = () => t.mock.method(Date, "now", () => Date.parse(expiresAt));
  assert.equal((await GET(request())).status, 410);
});
