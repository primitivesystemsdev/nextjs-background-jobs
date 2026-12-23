// Exercise the Next.js adapter in separate Node processes without serving HTTP.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("two synthetic sessions can reuse one ID across restarts", t => {
  const root = mkdtempSync(join(tmpdir(), "next-invoice-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const queue = "invoice-worker/first-job";
  mkdirSync(join(root, queue), { recursive: true });
  // Copy only reviewed code and the job definition. Leave the original queue alone.
  for (const file of [
    "adapter.mts", "invoice-worker/route.mjs", "invoice-worker/report.mts",
    ...["_serve.mjs", "check-job-input.mjs", "client.mjs", "worker.mjs", "job.json"].map(f => queue + "/" + f),
  ]) copyFileSync(join(import.meta.dirname, file), join(root, file));

  function run(...args) {
    return JSON.parse(execFileSync(process.execPath, args, {
      cwd: root, env: {}, timeout: 30_000, encoding: "utf8",
    }));
  }
  const work = () => run(queue + "/worker.mjs", "work-next");

  // A test fixture supplies the session separately from the Web Request.
  const caller = `
    import { invoiceRoute } from "./adapter.mts";
    const [session, path, body] = JSON.parse(process.argv[1]);
    const route = invoiceRoute(async () => session);
    const request = new Request("https://app.example" + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", "X-Owner": "alice" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const reply = await route(request);
    console.log(JSON.stringify({
      status: reply.status, value: await reply.json(),
      location: reply.headers.get("location"), cache: reply.headers.get("cache-control"),
    }));
  `;
  function call(session, path, body) {
    const reply = run("--input-type=module", "-e", caller, JSON.stringify([session, path, body]));
    assert.equal(reply.cache, "no-store");
    return reply;
  }

  const a = { id: "november", cents: [50, 75, 125] };
  const b = { id: "november", cents: [7] };
  const post = (session, invoice) => call(session, "/invoices", invoice);
  assert.equal(post(null, a).status, 401);
  assert.equal(post("bob", { ...b, owner: "alice" }).status, 400);
  const saved = post("alice", a);
  assert.equal(saved.status, 202);
  assert.equal(saved.location, "/invoices/november");
  assert.equal(saved.value.statusUrl, saved.location);
  const read = session => call(session, saved.location);
  assert.equal(read("alice").status, 202);
  assert.equal(work().status, "succeeded");

  // Bob sends Alice's ID and header. He cannot read her result.
  assert.equal(read(null).status, 401);
  const unknown = call("bob", saved.location + "?owner=alice");
  assert.equal(unknown.status, 503);
  assert.deepEqual(unknown.value, { status: "unknown" });
  assert.equal(post("alice", b).status, 409);
  assert.deepEqual(post("alice", a), saved);
  assert.deepEqual(post("bob", b), saved);
  assert.equal(read("bob").status, 202);
  assert.equal(work().status, "succeeded");

  for (const [session, count, total] of [["alice", 3, 250], ["bob", 1, 7]]) {
    const result = read(session);
    assert.equal(result.status, 200);
    assert.deepEqual(result.value, { status: "succeeded", result: { count, total } });
    t.diagnostic(`${session}  200  ${JSON.stringify(result.value)}`);
  }
  assert.equal(work().status, "idle");
});
