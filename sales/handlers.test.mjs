// After generation, run from the starter root. No listener or application queue.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { organizationSalesLookup, salesRecord, salesRoute } from "./handlers.mts";
import { readTotal } from "./read-total.mjs";

test("a lost sales reply and a duplicate ID stay with the approved owner", async t => {
  const cwd = process.cwd();
  const root = mkdtempSync(join(tmpdir(), "sales route "));
  t.after(() => {
    process.chdir(cwd);
    rmSync(root, { recursive: true, force: true });
  });
  for (const [dir, files] of [
    ["sales", ["report.ts", "subtotal.mjs"]],
    ["first-job-sales", ["job.json", "worker.mjs", "route.mjs", "client.mjs", "check-job-input.mjs", "_serve.mjs"]],
  ]) {
    mkdirSync(join(root, dir));
    for (const file of files) copyFileSync(join(cwd, dir, file), join(root, dir, file));
  }
  process.chdir(root);

  const one = { owner: "one", batches: 200 };
  const two = { owner: "two", batches: 3 };
  const url = "https://app.example/api/sales?id=may";
  async function call(method, snapshot, final = snapshot, body) {
    const calls = [];
    const handle = salesRoute(async (_, id, action) => {
      calls.push([id, action]);
      return calls.length === 1 ? snapshot : final;
    });
    const response = await handle(new Request(url, { method, body }));
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    if (calls.length) assert.deepEqual(calls[0], ["may", method === "POST" ? "save" : "read"]);
    if (response.status === 200) assert.deepEqual(calls.slice(1), [["may", "read"]]);
    return [response.status, await response.json()];
  }
  const pending = [202, { status: "pending" }];
  const done = [200, { status: "succeeded", result: { totalCents: 97059 } }];
  const saved = salesRecord("may", one);
  assert.deepEqual(saved.input, readFileSync(join(cwd, "sales/sample.json")));
  assert.equal((await call("GET", one))[0], 503);
  assert.equal((await call("POST", null))[0], 404);
  assert.equal((await call("POST", one, one, "{}"))[0], 400);
  assert.equal(existsSync("first-job-sales/requests.sqlite"), false);
  assert.deepEqual(await call("POST", two), pending);
  await call("POST", one); // Discard the reply, then use a fresh handler.
  assert.deepEqual(await call("GET", one), pending);
  assert.deepEqual(await call("POST", one), pending);
  for (const method of ["GET", "POST"]) {
    assert.equal((await call(method, { ...one, batches: 199 }))[0], 409);
  }

  const run = (args, input) => JSON.parse(execFileSync(process.execPath,
    ["first-job-sales/worker.mjs", ...args], { input, timeout: 30_000, env: {} }));
  run(["work-checked", saved.key], saved.input);
  assert.deepEqual(await call("GET", one), done);
  assert.deepEqual(await call("POST", one), done);
  assert.equal((await call("GET", one, null))[0], 404);
  assert.equal((await call("POST", one, null))[0], 404);
  assert.equal((await call("POST", one, two))[0], 503);
  assert.equal(await readTotal(async () => saved), "Total: 97059 cents");
  assert.deepEqual(await call("GET", two), pending);
  assert.deepEqual(run(["pending"]).ids, [salesRecord("may", two).key]);

  await t.test("switching organizations retains May's URL, not its result", async () => {
    const north = { organizationId: "north", user: { id: "buyer" } };
    const south = { ...north, organizationId: "south" };
    const records = [
      { organizationId: "north", userId: "buyer", id: "may", batches: 200 },
      { organizationId: "south", userId: "buyer", id: "may", batches: 3 },
    ];
    let current = north;
    let member = true;
    let switchOnRead = false;
    const lookup = organizationSalesLookup(async () => current, async (req, scope, action) => {
      if (!member || (action === "save" && req.headers.get("origin") !== "https://app.example")) return null;
      if (switchOnRead && action === "read") current = south;
      return records.find(row => row.organizationId === scope.organizationId &&
        row.userId === scope.userId && row.id === scope.id) ?? null;
    });
    const handle = salesRoute(lookup);
    const request = (method = "GET") => new Request(url, {
      method, headers: { origin: "https://app.example" },
    });
    async function check(req = request()) {
      const res = await handle(req);
      assert.equal(res.headers.get("cache-control"), "private, no-store");
      assert.match(res.headers.get("content-type"), /^application\/json/);
      return [res.status, await res.json()];
    }
    const denied = [404, { status: "not_found" }];
    assert.deepEqual(await check(new Request(url, { method: "POST" })), denied);
    assert.deepEqual(await check(request("POST")), pending);
    const snapshot = await lookup(request(), "may", "read");
    assert.ok(snapshot);
    const job = salesRecord("may", snapshot);
    run(["work-checked", job.key], job.input);
    assert.deepEqual(await check(), done);

    switchOnRead = true;
    assert.deepEqual(await check(), [503, { status: "unknown" }]);
    switchOnRead = false;
    assert.deepEqual(await check(request("POST")), pending);
    assert.deepEqual(await check(new Request(url + "&owner=north")), pending);
    member = false;
    assert.deepEqual(await check(), denied);
    assert.deepEqual(await check(request("POST")), denied);
    member = true;
    current = { organizationId: "north", user: { id: "other" } };
    assert.deepEqual(await check(), denied);
    current = { user: north.user };
    assert.deepEqual(await check(), denied);
    current = { user: null };
    assert.deepEqual(await check(), denied);
    current = north;
    assert.deepEqual(await check(), done);
  });
});
