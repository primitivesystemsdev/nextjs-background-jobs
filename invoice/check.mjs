// Run from the app root. Only the private copy gets a queue.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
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
  mkdirSync(join(root, job), { recursive: true });
  for (const file of [
    "invoice-worker/report.mts",
    ...["client.mjs", "worker.mjs", "check-job-input.mjs", "job.json", "_serve.mjs"].map(f => job + "/" + f),
  ]) copyFileSync(file, join(root, file));
  process.chdir(root);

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

  assert.equal((await call("GET", invoice))[0], 503);
  assert.equal(existsSync(job + "/requests.sqlite"), false);
  step("request"); // Discard the reply. The submitting process has exited.
  assert.deepEqual(await call("GET", invoice), [202, { status: "pending" }]);
  const conflict = [409, { error: "id_conflict" }];
  assert.deepEqual(await call("GET", changed), conflict);
  step("work");
  assert.deepEqual(await call("POST", changed), conflict);
  assert.deepEqual(await call("GET", changed), conflict);
  assert.deepEqual(await call("GET", { ...invoice, cents: [125, 75, 50] }), conflict);
  assert.deepEqual(await call("GET", invoice, changed), [409, { error: "snapshot_changed" }]);
  assert.equal((await call("GET", invoice, null))[0], 404);
  assert.equal((await call("GET", { ...invoice, owner: "other" }))[0], 503);
  assert.deepEqual(await call("GET", invoice), [200, { count: 3, total: 250 }]);
});
