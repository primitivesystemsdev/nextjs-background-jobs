// Exercise the Next.js adapter in separate Node processes without serving HTTP.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { confirmInvoice } from "./confirm.mts";

test("confirm a lost reply in the original session before reading the result", t => {
  const root = mkdtempSync(join(tmpdir(), "next-invoice-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const queue = "invoice-worker/first-job";
  mkdirSync(join(root, queue), { recursive: true });
  // Copy only reviewed code and the job definition. Leave the original queue alone.
  for (const file of [
    "adapter.mts", "confirm.mts", "invoice-worker/route.mjs", "invoice-worker/report.mts",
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
    import { confirmInvoice } from "./confirm.mts";
    const [session, path, body] = JSON.parse(process.argv[1]);
    const route = invoiceRoute(async () => session);
    const calls = [];
    let cache;
    async function send(path, init) {
      calls.push([init.method, path]);
      const headers = new Headers(init.headers);
      headers.set("X-Owner", "alice");
      const response = await route(new Request("https://app.example" + path, { ...init, headers }));
      cache = response.headers.get("cache-control");
      return response;
    }
    if (path === "confirm") {
      const check = await confirmInvoice(body, send);
      console.log(JSON.stringify({ check, calls, cache }));
    } else {
      const reply = await send(path, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      console.log(JSON.stringify({
        status: reply.status, value: await reply.json(),
        location: reply.headers.get("location"), cache,
      }));
    }
  `;
  function call(session, path, body) {
    const reply = run("--input-type=module", "-e", caller, JSON.stringify([session, path, body]));
    assert.equal(reply.cache, "no-store");
    if (path === "confirm") {
      assert.deepEqual(reply.calls, [["POST", "/invoices/requests/confirm"]]);
      return reply.check;
    }
    return reply;
  }

  const a = { id: "november", cents: [50, 75, 125] };
  const b = { id: "november", cents: [7] };
  const post = (session, invoice) => call(session, "/invoices", invoice);
  const confirm = (session, invoice) => call(session, "confirm", invoice);
  assert.deepEqual(confirm("alice", a), { status: "unknown" });
  assert.equal(existsSync(join(root, queue, "requests.sqlite")), false);
  assert.equal(post(null, a).status, 401);
  assert.equal(post("bob", { ...b, owner: "alice" }).status, 400);
  const saved = post("alice", a);
  assert.equal(saved.status, 202);
  assert.equal(saved.location, "/invoices/november");
  assert.equal(saved.value.statusUrl, saved.location);
  assert.equal(call("alice", saved.location).status, 202);
  assert.equal(work().status, "succeeded");

  // Bob sends Alice's ID and header. He cannot read her result.
  assert.equal(call(null, saved.location).status, 401);
  const unknown = call("bob", saved.location + "?owner=alice");
  assert.equal(unknown.status, 503);
  assert.deepEqual(unknown.value, { status: "unknown" });
  assert.equal(post("alice", b).status, 409);
  assert.deepEqual(post("alice", a), saved);
  assert.deepEqual(confirm("bob", a), { status: "unknown" });
  assert.deepEqual(confirm("alice", { ...a, cents: [125, 75, 50] }), { status: "conflict" });

  // Discard Bob's POST reply. The public URL alone could point to Alice's total.
  post("bob", b);
  assert.deepEqual(confirm(null, b), { status: "unknown" });
  assert.deepEqual(confirm("alice", b), { status: "conflict" });
  const match = confirm("bob", b);
  assert.deepEqual(match, { status: "pending", statusUrl: "/invoices/november" });
  assert.equal(call("bob", match.statusUrl).status, 202);
  assert.equal(work().status, "succeeded");
  assert.deepEqual(confirm("bob", { ...b, cents: [8] }), { status: "conflict" });
  assert.deepEqual(confirm("bob", b), { ...match, status: "succeeded" });

  for (const [session, url, count, total] of [
    ["alice", saved.location, 3, 250], ["bob", match.statusUrl, 1, 7],
  ]) {
    const result = call(session, url);
    assert.equal(result.status, 200);
    assert.deepEqual(result.value, { status: "succeeded", result: { count, total } });
    t.diagnostic(`${session}  200  ${JSON.stringify(result.value)}`);
  }
  assert.deepEqual(post("bob", b), saved);
  assert.equal(work().status, "idle");
});

for (const phase of ["headers", "body"]) {
  test(`a stalled confirmation (${phase}) stops without submitting or polling`, async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const calls = [];
    const late = Promise.withResolvers();
    let signal;
    const checking = confirmInvoice({ id: "november", cents: [7] }, async (path, init) => {
      calls.push([init.method, path]);
      signal = init.signal;
      if (phase === "headers") await late.promise;
      return { status: 200, json: () => late.promise };
    });
    await setImmediate(); // Let the body read start when headers arrived.
    t.mock.timers.tick(9_999);
    assert.equal(await Promise.race([checking, setImmediate("waiting")]), "waiting");
    t.mock.timers.tick(1);
    const result = await Promise.race([checking, setImmediate("still waiting")]);
    late.resolve({ status: "succeeded", statusUrl: "/invoices/november" });
    assert.deepEqual(result, { status: "unknown" });
    assert.equal(signal.aborted, true);
    assert.deepEqual(await checking, result);
    assert.deepEqual(calls, [["POST", "/invoices/requests/confirm"]]);
  });
}
