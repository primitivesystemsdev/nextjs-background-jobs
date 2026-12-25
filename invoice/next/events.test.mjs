import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { invoiceEvents } from "./events.mts";

const path = "/invoices/november";
const request = (suffix = "", options = {}) => new Request("https://app.test" + path + suffix, {
  headers: { Accept: "text/event-stream", "X-Owner": "alice" }, ...options,
});

// Node runs this test file in a separate process. Never copy a user's queue.
test("notify only the original owner, then read the amount in a separate GET", { timeout: 15_000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), "next-invoice-events-"));
  const original = process.cwd();
  t.after(() => {
    process.chdir(original);
    rmSync(root, { recursive: true, force: true });
  });
  const queue = "invoice-worker/first-job";
  mkdirSync(join(root, queue), { recursive: true });
  for (const file of ["invoice-worker/route.mjs", "invoice-worker/report.mts",
    ...["_serve.mjs", "check-job-input.mjs", "client.mjs", "worker.mjs", "job.json"].map(f => queue + "/" + f),
  ]) copyFileSync(join(import.meta.dirname, file), join(root, file));
  process.chdir(root);

  let owner;
  let reads = 0;
  const handle = invoiceEvents(async () => { reads++; return owner; });
  const submit = cents => handle(new Request("https://app.test/invoices", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "november", cents }),
  }));
  const listen = async signal => {
    const reply = await handle(request("", { signal }));
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get("content-type"), "text/event-stream");
    assert.match(reply.headers.get("cache-control"), /no-store/);
    assert.equal(reply.headers.get("x-accel-buffering"), "no");
    assert.equal(reply.headers.get("vary"), "Accept");
    const reader = reply.body.pipeThrough(new TextDecoderStream()).getReader();
    assert.equal((await reader.read()).value, "data: pending\n\n");
    return reader;
  };

  for (const [url, status] of [["", 401], ["?owner=alice", 404], ["/extra", 404]]) {
    const response = await handle(request(url));
    assert.equal(response.status, status);
    assert.equal(response.body, null);
  }
  owner = "alice";
  assert.equal((await submit([50, 75, 125])).status, 202);
  owner = "bob";
  assert.equal((await handle(request())).status, 503);
  assert.equal((await submit([7])).status, 202);

  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tick = ms => t.mock.timers.tick(ms);
  const changed = await listen();
  owner = "alice";
  tick(2_000);
  assert.equal((await changed.read()).value, "data: stop\n\n");
  assert.ok((await changed.read()).done);

  const controller = new AbortController();
  const aborted = await listen(controller.signal);
  controller.abort();
  assert.ok((await aborted.read()).done);
  const cancelled = await handle(request());
  await cancelled.body.cancel();
  const before = reads;
  tick(20_000);
  assert.equal(reads, before);

  const waiting = await listen();
  execFileSync(process.execPath, [queue + "/worker.mjs", "work-next"], { env: {}, timeout: 10_000 });
  tick(2_000);
  assert.equal((await waiting.read()).value, "data: ready\n\n");
  assert.ok((await waiting.read()).done);
  assert.equal(await (await handle(request())).text(), "data: ready\n\n");
  const result = await handle(request("", { headers: { Accept: "application/json" } }));
  assert.equal(result.headers.get("vary"), "Accept");
  assert.deepEqual(await result.json(), { status: "succeeded", result: { count: 3, total: 250 } });

  owner = "bob";
  const pending = await listen();
  tick(15_000);
  assert.equal((await pending.read()).value, "data: stop\n\n");
  assert.ok((await pending.read()).done);
});

test("a stalled first session check cannot hold the request open", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const handle = invoiceEvents(() => new Promise(() => {}));
  const response = handle(request());
  t.mock.timers.tick(15_000);
  assert.equal((await response).status, 503);
});
