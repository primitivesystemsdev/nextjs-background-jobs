import assert from "node:assert/strict";
import { hash, randomUUID } from "node:crypto";
import { getEventListeners } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { NextRequest } from "next/server.js";
import { recentExports, submitExport } from "./app/export-client.ts";
import { exportStatus } from "./app/export-status.ts";
import { observeExport } from "./app/observe-export.ts";
import job from "./jobs/report.ts";

// Hold each read open and run timers by hand.
function watch(t, visibilityState = "visible") {
  const page = Object.assign(new EventTarget(), { visibilityState });
  const timers = new Map();
  const reads = [];
  const labels = [];
  let now = 0;
  globalThis.document = page;
  t.after(() => delete globalThis.document);
  t.mock.method(performance, "now", () => now);
  t.mock.method(globalThis, "setTimeout", (run, delay) => {
    const id = Symbol();
    timers.set(id, { run, delay });
    return id;
  });
  t.mock.method(globalThis, "clearTimeout", (id) => timers.delete(id));
  t.mock.method(globalThis, "fetch", (url, options) => {
    const { promise, resolve, reject } = Promise.withResolvers();
    const { signal } = options;
    signal.addEventListener("abort", () => reject(signal.reason));
    reads.push({ url, options, resolve, done: false });
    return promise;
  });
  return {
    reads,
    labels,
    start: () =>
      observeExport("/api/exports?id=one", exportStatus, (state) =>
        labels.push(state.label),
      ),
    // Outstanding reads, pending timers and visibility listeners.
    active: () => [
      reads.filter((read) => !read.done && !read.options.signal.aborted).length,
      timers.size,
      getEventListeners(page, "visibilitychange").length,
    ],
    async reply(status, http = 200) {
      const read = reads.at(-1);
      read.done = true;
      read.resolve(Response.json({ status }, { status: http }));
      await settle();
    },
    async tick() {
      const [[id, { run, delay }]] = timers;
      timers.delete(id);
      now += delay;
      run();
      await settle();
      return delay;
    },
    turn(state) {
      page.visibilityState = state;
      page.dispatchEvent(new Event("visibilitychange"));
    },
  };
}

test("check a running export quickly, then back off", async (t) => {
  const view = watch(t);
  const stop = view.start();
  const delays = [];
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(view.active(), [1, 1, 1]);
    await view.reply("running");
    assert.deepEqual(view.active(), [0, 1, 1]);
    delays.push(await view.tick());
  }
  assert.deepEqual(
    delays,
    [500, 500, 500, 500, 1000, 2000, 4000, 8000, 10000, 10000],
  );
  assert.equal(view.reads.length, 11);
  for (const { url, options } of view.reads) {
    assert.equal(url, "/api/exports?id=one");
    assert.equal(options.method ?? "GET", "GET");
    assert.equal(options.cache, "no-store");
    assert.equal(options.redirect, "error");
  }
  stop();
  await settle();
  assert.deepEqual(view.active(), [0, 0, 0]);
  assert.deepEqual(view.labels, Array(10).fill("Preparing file…"));
});

test("stop on a final, unknown or stalled read", async (t) => {
  const view = watch(t);
  for (const [status, label, http] of [
    ["succeeded", "Verify and download ↓"],
    ["failed", "Job failed"],
    ["cancelled", "Job cancelled"],
    ["timed_out", "Worker timed out"],
    ["unknown", "Check again"],
    ["running", "Check again", 503],
  ]) {
    view.start();
    await view.reply(status, http);
    assert.equal(view.labels.at(-1), label);
    assert.deepEqual(view.active(), [0, 0, 0]);
  }

  view.start();
  assert.equal(await view.tick(), 10000);
  assert.ok(view.reads.at(-1).options.signal.aborted);
  assert.equal(view.labels.at(-1), "Check again");
  assert.deepEqual(view.active(), [0, 0, 0]);

  // Returning to the page does not replace the manual check.
  const count = view.reads.length;
  view.turn("hidden");
  view.turn("visible");
  assert.equal(view.reads.length, count);
  view.start();
  assert.equal(view.reads.length, count + 1);
  await view.reply("succeeded");
  assert.equal(view.labels.at(-1), "Verify and download ↓");
});

test("pause while hidden and ignore late replies", async (t) => {
  const view = watch(t, "hidden");
  const stop = view.start();
  assert.equal(view.reads.length, 0);
  assert.deepEqual(view.active(), [0, 0, 1]);

  view.turn("visible");
  assert.equal(view.reads.length, 1);
  await view.reply("queued");
  view.turn("hidden");
  assert.deepEqual(view.active(), [0, 0, 1]);
  view.turn("visible");
  assert.equal(view.reads.length, 2);

  // This reply arrives just before the page is hidden, but is handled after.
  let late = view.reply("failed");
  view.turn("hidden");
  view.turn("visible");
  await late;
  assert.equal(view.reads.length, 3);
  assert.deepEqual(view.active(), [1, 1, 1]);
  assert.deepEqual(view.labels, ["Queued…"]);

  late = view.reply("succeeded");
  stop();
  await late;
  view.turn("visible");
  assert.equal(view.reads.length, 3);
  assert.deepEqual(view.active(), [0, 0, 0]);
  assert.deepEqual(view.labels, ["Queued…"]);
});

test("an exact lookup never substitutes a page of other exports", async (t) => {
  const request = randomUUID();
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, { method = "GET" }) => {
    calls.push([method, url]);
    return Response.json({ exports: [{ id: randomUUID(), run: "other" }] });
  });
  await assert.rejects(recentExports(undefined, { request }), /Could not read/);
  assert.deepEqual(calls, [["GET", "/api/exports?id=" + request + "&receipt=1"]]);
});

test("a missing demo session stops before reading a fresh list", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, { method = "GET" }) => {
    calls.push(method);
    return method === "POST"
      ? Response.json({}, { status: 401 })
      : Response.json({ exports: [] });
  });

  const reply = await submitExport(randomUUID());
  assert.equal(reply.items, null);
  assert.match(reply.notice, /cookies.*reload/);
  assert.deepEqual(calls, ["POST"]);
});

test("a stalled receipt body gets one fresh read, never a second POST", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const id = randomUUID();
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, { method = "GET", signal }) => {
    calls.push({ url, method, signal });
    if (calls.length === 2)
      return Response.json({ exports: [{ id, run: "saved" }] });
    // The headers arrived, but the JSON body never finished.
    return new Response(
      new ReadableStream({
        start(stream) {
          signal?.addEventListener("abort", () => stream.error(signal.reason));
        },
      }),
      { status: method === "POST" ? 202 : 200 },
    );
  });

  const pending = submitExport(id);
  await settle();
  t.mock.timers.tick(10_000);
  await settle();
  assert.deepEqual(calls.map(({ method, url }) => [method, url]), [
    ["POST", "/api/exports?id=" + id],
    ["GET", "/api/exports"],
  ]);
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(calls[1].signal.aborted, false);
  assert.equal((await pending).items[0].run, "saved");

  const tab = new AbortController();
  const list = recentExports(tab.signal);
  await settle();
  t.mock.timers.tick(10_000);
  await assert.rejects(list, /Reload recent exports/);
  assert.equal(tab.signal.aborted, false);
  assert.equal(getEventListeners(tab.signal, "abort").length, 0);
});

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
  let submit = () => Response.json({ id: run.id });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = new URL(url).pathname;
    requests.push(path);
    if (path === "/v1/jobs/report/runs") return submit(options);
    if (path === "/v1/runs/" + run.id) return Response.json(snapshot);
    onDownload?.();
    return new Response(body);
  });
  const host = "127.0.0.1:4470";
  const origin = "http://" + host;
  const url = origin + "/api/exports?id=" + randomUUID() + "&file=1";
  const request = (who = "a", method = "GET", target = url) =>
    new NextRequest(target, {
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

  await t.test("follow each SDK status without resubmitting", async () => {
    const check = url.split("&file=")[0];
    for (const [status, action, label] of [
      ["queued", "poll"],
      ["starting", "poll"],
      ["running", "poll"],
      ["retry_wait", "poll"],
      ["cancel_requested", "poll"],
      ["cancelled", "stop", "Job cancelled"],
      ["timed_out", "stop", "Worker timed out"],
      ["failed", "stop", "Job failed"],
      ["succeeded", "download"],
    ]) {
      snapshot = { ...run, status };
      requests.length = 0;
      const result = await GET(request("a", "GET", check));
      assert.equal(result.status, 200);
      const data = await result.json();
      assert.equal(data.status, status);
      const state = exportStatus(data.status);
      assert.equal(state.action, action, status);
      if (label) assert.equal(state.label, label);
      assert.deepEqual(requests, ["/v1/runs/" + run.id]);
    }
    for (const value of [null, "unknown", "toString"])
      assert.equal(exportStatus(value).action, "check");
    snapshot = run;
  });

  await t.test("read the saved request when the tab misses HTTP 202", async (t) => {
    const key = randomUUID();
    const saved = "run_" + "8".repeat(32);
    const worker = globalThis.fetch;
    const calls = [];
    const replies = [];
    let scenario = "lost";
    requests.length = 0;
    submit = () => Response.json({ id: saved });

    t.mock.method(globalThis, "fetch", async (path, options = {}) => {
      if (!String(path).startsWith("/api/exports")) return worker(path, options);
      const method = options.method || "GET";
      calls.push([method, path]);
      if (method === "POST") {
        const reply = await POST(request("a", "POST", origin + path));
        replies.push(reply.status);
        if (scenario === "lost") throw Error("tab missed the response");
        return reply;
      }
      if (scenario === "offline") throw Error("cannot refresh");
      const who = scenario === "changed" ? "b" : "a";
      return GET(request(who, "GET", origin + path));
    });

    const found = await submitExport(key);
    assert.deepEqual(calls, [
      ["POST", "/api/exports?id=" + key],
      ["GET", "/api/exports"],
    ]);
    assert.deepEqual(replies, [202]);
    assert.equal(found.items.find((item) => item.id === key).run, saved);
    assert.match(found.notice, /saved receipt/);
    assert.ok(found.notice.includes(key.slice(0, 8)));
    assert.doesNotMatch(found.notice, /HTTP 202/);

    // A stale Recover button can point at another checkout on the same port.
    scenario = "stale";
    const missing = randomUUID();
    const stale = await submitExport(missing, "recover");
    assert.equal(stale.items, null);
    assert.match(stale.notice, /original checkout/);
    const check = origin + "/api/exports?id=" + missing;
    assert.equal((await GET(request("a", "GET", check))).status, 404);

    scenario = "offline";
    const unavailable = await submitExport(key, "recover");
    assert.equal(unavailable.items, null);
    assert.match(unavailable.notice, /HTTP 200.*Reload/);

    scenario = "changed";
    const changed = await submitExport(key);
    assert.equal(changed.items, null);
    assert.match(changed.notice, /original browser/);
    assert.deepEqual(replies, [202, 404, 200, 200]);
    assert.deepEqual(requests, ["/v1/jobs/report/runs"]);
  });

  await t.test("recover past ten newer exports in the same session", async (t) => {
    // Keep every timestamp identical to exercise the tie-breaker.
    t.mock.method(Date, "now", () => 1_800_000_000_000);
    const worker = globalThis.fetch;
    const calls = [];
    t.mock.method(globalThis, "fetch", async (path, options = {}) => {
      if (!String(path).startsWith("/api/exports")) return worker(path, options);
      const method = options.method || "GET";
      calls.push([method, path]);
      return (method === "POST" ? POST : GET)(request("c", method, origin + path));
    });
    const id = randomUUID();
    const sent = [];
    const saved = "run_" + "9".repeat(32);
    submit = ({ headers }) => {
      sent.push(headers["idempotency-key"]);
      if (sent.length === 1) throw Error("reply lost");
      return Response.json({ id: saved });
    };
    assert.equal((await submitExport(id)).items[0].run, null);

    const db = new DatabaseSync(join(dir, "owners.sqlite"));
    try {
      const newer = () =>
        db.prepare("INSERT INTO exports (id,owner,created) VALUES(?,?,?)").run(
          randomUUID(),
          hash("sha256", "c".repeat(64)),
          Date.now(),
        );
      for (let i = 0; i < 10; i++) newer();
      const { items, older } = await recentExports();
      assert.equal(items.length, 10);
      assert.equal(older, items.at(-1).id);
      newer(); // Another tab added an export after this page was read.
      const path = "/api/exports?before=" + older;
      for (const who of ["a", "x"]) {
        const denied = await GET(request(who, "GET", origin + path));
        assert.equal(denied.status, 404);
        assert.equal(denied.headers.get("set-cookie"), null);
      }
      // Reopen the exact link with no cursor, even before a run ID exists.
      const link = "/api/exports?id=" + id + "&receipt=1";
      const selected = { request: id };
      const beforeOpen = requests.length;
      const opened = await recentExports(undefined, selected);
      assert.deepEqual(calls.at(-1), ["GET", link]);
      assert.deepEqual(opened.items.map((row) => [row.id, row.run]), [[id, null]]);
      for (const who of ["a", "x"]) {
        const denied = await GET(request(who, "GET", origin + link));
        assert.equal(denied.status, 404);
        assert.equal(denied.headers.get("set-cookie"), null);
      }
      assert.equal(requests.length, beforeOpen);

      const previous = await recentExports(undefined, older);
      assert.deepEqual(previous.items.map((row) => row.id), [id]);
      assert.equal(previous.older, undefined);
      assert.equal(sent.length, 1);
      const recovered = await submitExport(id, "recover", older);
      assert.deepEqual(calls.slice(-2), [
        ["POST", "/api/exports?recover=" + id],
        ["GET", path],
      ]);
      assert.equal(recovered.items[0].run, saved);
      const afterRecovery = requests.length;
      const reopened = await recentExports(undefined, selected);
      assert.equal(reopened.items[0].run, saved);
      assert.equal(requests.length, afterRecovery);
      assert.ok(sent[0]);
      assert.deepEqual(sent, [sent[0], sent[0]]);
    } finally {
      db.close();
    }
  });

  await t.test(
    "a lost December reply stays with December after changing the picker",
    async (t) => {
      const key = randomUUID();
      const saved = "run_" + "d".repeat(32);
      const sent = [];
      const worker = globalThis.fetch;
      const december = csv.replaceAll("2026-11", "2026-12");
      assert.equal(Buffer.byteLength(december), Buffer.byteLength(csv));
      let selected = csv;
      let downloads = 0;
      t.mock.method(globalThis, "fetch", async (path, options = {}) => {
        if (!String(path).startsWith("/api/exports")) {
          const { pathname } = new URL(path);
          if (pathname === "/v1/runs/" + saved)
            return Response.json({
              ...run,
              id: saved,
              artifacts: [{ ...report, digest: hash("sha256", selected) }],
            });
          if (pathname === "/v1/artifacts/" + report.id + "/download") {
            downloads++;
            return new Response(selected);
          }
          return worker(path, options);
        }
        const method = options.method || "GET";
        return (method === "POST" ? POST : GET)(
          request("d", method, origin + path),
        );
      });
      const target = origin + "/api/exports?id=" + key;
      const link = { request: key };
      const send = (month) => submitExport(key, "new", link, month);
      submit = ({ headers, body }) => {
        sent.push([headers["idempotency-key"], JSON.parse(body).input]);
        if (sent.length === 1) throw Error("lost reply");
        return Response.json({ id: saved });
      };
      const first = await send("2026-12");
      assert.equal(first.items[0].run, null);
      assert.equal(first.items[0].month, "2026-12");
      assert.deepEqual(sent[0][1], { accountId: "demo", month: "2026-12" });
      assert.equal((await POST(request("d", "POST", target))).status, 409);
      assert.equal((await POST(request("e", "POST", target))).status, 404);
      assert.equal(sent.length, 1);

      const restored = await submitExport(key, "recover", link, "2026-11");
      assert.equal(restored.items[0].run, saved);
      assert.equal(restored.items[0].month, "2026-12");
      assert.ok(sent[0][0]);
      assert.deepEqual(sent, [sent[0], sent[0]]);
      assert.equal((await POST(request("d", "POST", target))).status, 409);
      assert.match((await send("2026-11")).notice, /different month/);
      for (const suffix of [
        "",
        "&month=2027-01",
        "&month=",
        "&month=2026-12&month=2026-11",
        "&month=2026-12&id=" + key,
      ]) {
        assert.equal(
          (
            await POST(
              request("d", "POST", target.replace("?id=", "?new=") + suffix),
            )
          ).status,
          400,
        );
      }
      assert.equal(sent.length, 2);

      const download = (who) => GET(request(who, "GET", target + "&file=1"));
      assert.equal((await download("e")).status, 404);
      assert.equal((await download("d")).status, 502); // November under December's ID
      assert.equal(downloads, 0);
      selected = december;
      const result = await download("d");
      assert.equal(result.status, 200);
      assert.equal(await result.text(), december);
      assert.equal(downloads, 1);
    },
  );

  await t.test("only a first rejection is final", async () => {
    const base = origin + "/api/exports";
    const target = () => base + "?id=" + randomUUID();
    const post = (url, owner = "a") => POST(request(owner, "POST", url));
    const get = (url) => GET(request("a", "GET", url));
    const recent = async () => (await (await get(base)).json()).exports[0];
    const reject = () =>
      Response.json({ error: "private detail" }, { status: 422 });
    submit = reject;
    const refused = target();
    requests.length = 0;
    const response = await post(refused);
    assert.equal(response.status, 422);
    assert.doesNotMatch(await response.text(), /private detail|recover/i);
    assert.equal((await recent()).rejected, 1);
    assert.equal((await get(refused)).status, 422);
    assert.equal((await post(refused, "b")).status, 404);
    assert.equal((await post(refused)).status, 422);
    assert.equal(requests.length, 1);

    const lost = target();
    const sends = [];
    let reply = () => {
      throw Error("lost reply");
    };
    submit = ({ headers, body }) => {
      sends.push([headers["idempotency-key"], body]);
      return reply();
    };
    assert.equal((await post(lost)).status, 503);
    reply = reject;
    assert.equal((await post(lost)).status, 409);
    assert.equal((await recent()).rejected, 0);
    reply = () => Response.json({ id: "run_" + "4".repeat(32) });
    const recover = lost.replace("?id=", "?recover=");
    assert.equal((await post(recover, "b")).status, 404);
    assert.equal((await post(recover)).status, 202);
    assert.equal((await post(recover)).status, 200);
    assert.ok(sends[0][0]);
    assert.deepEqual(sends, Array(3).fill(sends[0]));
  });

  await t.test(
    "an older unresolved request may already have been accepted",
    async () => {
      const id = randomUUID();
      const target = origin + "/api/exports?id=" + id;
      const post = () => POST(request("a", "POST", target));
      const db = new DatabaseSync(join(dir, "owners.sqlite"));
      try {
        db.prepare("INSERT INTO exports (id,owner,created) VALUES(?,?,?)").run(
          id,
          hash("sha256", "a".repeat(64)),
          Date.now(),
        );
      } finally {
        db.close();
      }
      submit = () => Response.json({}, { status: 422 });
      assert.equal((await post()).status, 409);
      submit = () => Response.json({ id: "run_" + "7".repeat(32) });
      assert.equal((await post()).status, 202);
      assert.equal((await post()).status, 200);
    },
  );

  await t.test("a late rejection cannot erase an earlier outcome", async () => {
    const base = origin + "/api/exports";
    for (const confirmed of [true, false]) {
      const target = base + "?id=" + randomUUID();
      const post = () => POST(request("a", "POST", target));
      const waiting = Promise.withResolvers();
      const sent = Promise.withResolvers();
      const receipt = { id: "run_" + (confirmed ? "5" : "6").repeat(32) };
      const sends = [];
      submit = ({ headers, body }) => {
        sends.push([headers["idempotency-key"], body]);
        if (sends.length === 1) {
          sent.resolve();
          return waiting.promise;
        }
        if (!confirmed && sends.length === 2) throw Error("reply lost");
        return Response.json(receipt);
      };
      const late = post();
      await sent.promise;
      const other = await post();
      waiting.resolve(Response.json({}, { status: 422 }));
      const result = await late;
      assert.equal(other.status, confirmed ? 202 : 503);
      assert.equal(result.status, confirmed ? 200 : 409);
      if (confirmed) assert.equal((await result.json()).run, receipt.id);
      const list = await (await GET(request("a", "GET", base))).json();
      const row = list.exports.find(
        (item) => base + "?id=" + item.id === target,
      );
      assert.equal(row.rejected, 0);
      assert.equal(row.run, confirmed ? receipt.id : null);
      assert.equal((await post()).status, confirmed ? 200 : 202);
      assert.deepEqual(sends, Array(confirmed ? 2 : 3).fill(sends[0]));
    }
  });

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
