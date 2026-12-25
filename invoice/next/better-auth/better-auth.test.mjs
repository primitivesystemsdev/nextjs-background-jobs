import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { testUtils } from "better-auth/plugins";
import { betterAuthInvoice } from "./better-auth.mts";
import { confirmInvoice } from "../confirm.mts";

const origin = "https://app.test";
const path = "/invoices/november";
const sse = { headers: { Accept: "text/event-stream" } };

test("configure the public origin explicitly", () => {
  for (const invalid of ["", "null", "http://app.test", "https://app.test/", "https://*.app.test",
    "https://app.test/path", "https://app.test?x", "https://user@app.test"]) {
    assert.throws(() => betterAuthInvoice(invalid, async () => null), TypeError);
  }
  for (const valid of [origin, "http://127.0.0.1:3000", "http://[::1]:3000"]) {
    assert.equal(typeof betterAuthInvoice(valid, async () => null), "function");
  }
});

// Node runs this test file in a separate process. Never copy a user's queue or auth database.
test("check the live session on every read and keep the invoice with its owner", { timeout: 30_000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), "next-invoice-auth-"));
  const original = process.cwd();
  const database = new DatabaseSync(":memory:");
  t.after(() => {
    process.chdir(original);
    database.close();
    rmSync(root, { recursive: true, force: true });
  });
  const queue = "invoice-worker/first-job";
  mkdirSync(join(root, queue), { recursive: true });
  for (const file of ["invoice-worker/route.mjs", "invoice-worker/report.mts",
    ...["_serve.mjs", "check-job-input.mjs", "client.mjs", "worker.mjs", "job.json"].map(f => queue + "/" + f),
  ]) copyFileSync(join(import.meta.dirname, "..", file), join(root, file));

  // Keep the exercise local.
  process.env.BETTER_AUTH_TELEMETRY = "0";
  const secret = randomBytes(32).toString("base64url");
  const auth = betterAuth({
    database, secret, baseURL: origin,
    session: { cookieCache: { enabled: true } },
    telemetry: { enabled: false },
    logger: { disabled: true },
    plugins: [testUtils()],
  });
  await (await getMigrations(auth.options)).runMigrations();
  const ctx = await auth.$context;

  // Assertion messages must never print these values.
  const secrets = [secret];
  const assertClean = (content, where) => {
    for (const value of secrets) assert.ok(!content.includes(value), "Private auth data in " + where);
  };
  async function createUser(email) {
    secrets.push(email);
    return (await ctx.test.saveUser(ctx.test.createUser({ email }))).id;
  }
  // Return a Cookie header that includes the cached session, as a browser would send.
  async function signIn(userId) {
    const headers = await ctx.test.getAuthHeaders({ userId });
    const session = await auth.api.getSession({ headers, returnHeaders: true });
    assert.ok(session.response?.user.id === userId);
    const cached = session.headers.getSetCookie().map(cookie => cookie.split(";", 1)[0]);
    assert.ok(cached.some(cookie => cookie.includes("session_data")), "Expected a cached session cookie");
    return [headers.get("cookie"), ...cached].join("; ");
  }
  const aliceId = await createUser("alice@example.test");
  const bobId = await createUser("bob@example.test");
  let alice = await signIn(aliceId);
  const bob = await signIn(bobId);
  process.chdir(root);

  const lookups = [];
  const handle = betterAuthInvoice(origin, input => {
    lookups.push(input.query);
    return auth.api.getSession(input);
  });
  async function send(cookie, url, init = {}, from = init.method === "POST" ? origin : null) {
    const headers = new Headers(init.headers);
    if (cookie) headers.set("Cookie", cookie);
    if (from !== null) headers.set("Origin", from);
    const reply = await handle(new Request(origin + url, { ...init, headers }));
    assert.ok(!reply.headers.has("set-cookie"), "Unexpected Set-Cookie");
    assertClean([...reply.headers].join("\n"), "response headers");
    if (reply.headers.get("content-type") !== "text/event-stream") {
      assertClean(await reply.clone().text(), "a response body");
    }
    return reply;
  }
  const post = cents => ({
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "november", cents }),
  });
  const status = async (...args) => (await send(...args)).status;
  const confirm = (cookie, cents) =>
    confirmInvoice({ id: "november", cents }, (url, init) => send(cookie, url, init));
  const work = () => JSON.parse(execFileSync(process.execPath, [queue + "/worker.mjs", "work-next"], {
    env: {}, timeout: 10_000, encoding: "utf8",
  })).status;
  // Read "pending", then return a function that expects one last event.
  async function listen(cookie) {
    const reply = await send(cookie, path, sse);
    assert.equal(reply.status, 200);
    const reader = reply.body.pipeThrough(new TextDecoderStream()).getReader();
    assert.equal((await reader.read()).value, "data: pending\n\n");
    return async state => {
      assert.equal((await reader.read()).value, `data: ${state}\n\n`);
      assert.ok((await reader.read()).done);
    };
  }

  // Reject bad origins before any session lookup. Nothing is saved.
  for (const from of [null, "", "null", "http://app.test", "https://app.test.evil.test"]) {
    for (const url of ["/invoices", "/invoices/requests/confirm"]) {
      assert.equal(await status(alice, url, post([9]), from), 403);
    }
  }
  assert.equal(await status(alice, path, {}, "https://evil.test"), 403);
  assert.equal(await status(alice, path, sse, "https://evil.test"), 403);
  assert.equal(lookups.length, 0);

  // Signed out.
  assert.equal(await status(null, "/invoices", post([9])), 401);
  assert.equal(await status(null, path), 401);
  assert.equal(await status(null, path, sse), 401);

  // Both accounts use the same invoice ID. Bob loses his POST reply.
  const saved = await send(alice, "/invoices", post([50, 75, 125]));
  assert.equal(saved.status, 202);
  assert.equal(saved.headers.get("location"), path);
  assert.equal(await status(bob, path), 503);
  assert.deepEqual(await confirm(bob, [7]), { status: "unknown" });
  await send(bob, "/invoices", post([7]));
  assert.deepEqual(await confirm(bob, [7]), { status: "pending", statusUrl: path });
  assert.equal(await status(alice, path, {}, origin), 202);

  // Signing out ends an open stream at the next check, well before its 15-second deadline.
  const stopped = await listen(alice);
  const started = performance.now();
  await auth.api.signOut({ headers: new Headers({ cookie: alice }) });
  await stopped("stop");
  assert.ok(performance.now() - started < 10_000, "The stream outlived the session");

  // The signed-out session should no longer be usable on any invoice path.
  assert.equal(await status(alice, path), 401);
  assert.equal(await status(alice, path, sse), 401);
  assert.equal(await status(alice, "/invoices", post([50, 75, 125])), 401);
  assert.equal(await status(bob, path), 202);

  // Workers run in separate processes and take the oldest request first.
  assert.equal(work(), "succeeded");
  const ready = await listen(bob);
  assert.equal(work(), "succeeded");
  await ready("ready");
  assert.equal(work(), "idle");
  assert.equal(await status(alice, path), 401);

  // A new session for the same user ID can read the original invoice.
  alice = await signIn(aliceId);
  for (const [cookie, count, total] of [[alice, 3, 250], [bob, 1, 7]]) {
    const result = await send(cookie, path);
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { status: "succeeded", result: { count, total } });
  }

  for (const query of lookups) {
    assert.deepEqual(query, { disableCookieCache: true, disableRefresh: true });
  }
  assert.ok(existsSync(join(root, queue, "requests.sqlite")));
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) assertClean(readFileSync(join(entry.parentPath, entry.name)), entry.name);
  }
});
