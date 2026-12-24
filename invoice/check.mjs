// Run from the app root. Only the private copy gets a queue.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { invoiceHandlers } from "./handlers.mts";

test("a lost POST can be checked after restart without serving an older invoice", async t => {
  const cwd = process.cwd();
  const root = mkdtempSync(join(tmpdir(), "invoice-check-"));
  t.after(() => {
    process.chdir(cwd);
    rmSync(root, { recursive: true, force: true });
  });
  const job = "invoice-worker/first-job";
  const separate = JSON.parse(readFileSync(job + "/job.json", "utf8")).state === "separate";
  const state = job + "/state";
  function startApp(name) {
    const app = join(root, name);
    mkdirSync(join(app, separate ? state : job), { recursive: true });
    for (const file of [
      "invoice-worker/report.mts",
      ...["client.mjs", "worker.mjs", "check-job-input.mjs", "job.json", "_serve.mjs"].map(f => job + "/" + f),
    ]) copyFileSync(join(cwd, file), join(app, file));
    process.chdir(app);
  }
  function freshQueue(name) {
    startApp(name);
    if (!separate) return;
    // Only the test's new, empty state directory. Never prepare the caller's queue.
    execFileSync(process.execPath, [job + "/worker.mjs", "prepare-state"], { env: {}, timeout: 30_000 });
  }

  const step = action => execFileSync(process.execPath, [join(import.meta.dirname, "try.mjs"), action],
    { env: {}, timeout: 30_000, stdio: "pipe" });
  const invoice = { owner: "example-owner", cents: [50, 75, 125] };
  const changed = { ...invoice, cents: [50, 75, 126] };
  async function call(method, first, last = first) {
    let reads = 0;
    const route = invoiceHandlers(async () => reads++ === 0 ? first : last);
    const reply = await route[method](new Request("https://app.example/api/invoices?id=example-invoice", { method }));
    assert.equal(reply.headers.get("cache-control"), "private, no-store");
    return [reply.status, await reply.json()];
  }

  freshQueue("first");
  assert.equal((await call("GET", invoice))[0], 503);
  assert.equal(existsSync(job + "/requests.sqlite"), false);
  const other = { owner: "second-owner", cents: [7] };
  const pending = [202, { status: "pending" }];
  assert.deepEqual(await call("POST", other), pending);
  step("request"); // Discard the reply. The submitting process has exited.
  if (separate) {
    startApp("replacement");
    // A fresh build without its volume must not silently create a second queue.
    assert.deepEqual(await call("POST", invoice), [503, { error: "save_unknown" }]);
    assert.equal(existsSync(state + "/requests.sqlite"), false);
    assert.equal(existsSync(job + "/requests.sqlite"), false);
    renameSync(join(root, "first", state), state);
  }
  assert.deepEqual(await call("GET", invoice), pending);
  const conflict = [409, { error: "id_conflict" }];
  assert.deepEqual(await call("GET", changed), conflict);
  step("work");
  assert.deepEqual(await call("GET", other), pending); // Older job, same ID, different owner.
  assert.deepEqual(await call("POST", changed), conflict);
  assert.deepEqual(await call("GET", changed), conflict);
  assert.deepEqual(await call("GET", { ...invoice, cents: [125, 75, 50] }), conflict);
  assert.deepEqual(await call("GET", invoice, changed), [409, { error: "snapshot_changed" }]);
  assert.equal((await call("GET", invoice, null))[0], 404);
  assert.equal((await call("GET", { ...invoice, owner: "other" }))[0], 503);
  assert.deepEqual(await call("GET", invoice), [200, { count: 3, total: 250 }]);

  // A different queue can hold the same owner and ID with different amounts.
  freshQueue("different");
  assert.deepEqual(await call("POST", changed), pending);
  assert.throws(() => step("work"), { status: 1 });
  assert.deepEqual(await call("GET", changed), pending);
});
