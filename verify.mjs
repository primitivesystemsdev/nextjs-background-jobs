// Black-box recovery check. Everything runs on 127.0.0.1, with no cloud key.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { hash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
const state = await mkdtemp(join(tmpdir(), "export-demo-"));
async function port() {
  const s = createServer().listen(0, "127.0.0.1");
  await once(s, "listening");
  const n = s.address().port;
  await new Promise((r) => s.close(r));
  return n;
}
const apiPort = await port(),
  webPort = await port();
const origin = "http://127.0.0.1:" + webPort;
const api = origin + "/api/exports";
const started = performance.now();
const procs = new Set();
let paused = true;
async function launch(args, url) {
  const proc = spawn(process.execPath, args, {
    stdio: "inherit",
    env: {
      PATH: process.env.PATH,
      HOME: state,
      DEMO_DIR: state,
      DEMO_DROP_FIRST: "1",
      DEMO_PAUSED: paused ? "1" : "0",
      NEXT_TELEMETRY_DISABLED: "1",
      DEMO_WORKER_PORT: String(apiPort),
    },
  });
  procs.add(proc);
  for (let i = 0; i < 150; i++) {
    if (proc.exitCode !== null) throw Error("Local server failed.");
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(800) });
      await r.body?.cancel();
      if (r.status < 500) return;
    } catch {}
    await delay(90);
  }
  throw Error("Local server did not start.");
}
async function start() {
  await launch(["worker.mjs"], "http://127.0.0.1:" + apiPort);
  await launch(
    [
      "node_modules/next/dist/bin/next",
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      String(webPort),
    ],
    origin,
  );
}
async function stop() {
  await Promise.all(
    [...procs].map(async (p) => {
      if (p.exitCode === null && p.signalCode === null) {
        const done = once(p, "exit");
        p.kill("SIGTERM");
        const timeout = setTimeout(() => p.kill("SIGKILL"), 5000);
        await done;
        clearTimeout(timeout);
      }
    }),
  );
  procs.clear();
}
async function session() {
  const r = await fetch(api);
  assert.equal(r.status, 200);
  const cookie = r.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
  return cookie.split(";")[0];
}
const requestId = randomUUID();
const path = api + "?id=" + requestId;
const post = (cookie, site = origin) =>
  fetch(api + "?new=" + requestId + "&month=2026-12", {
    method: "POST",
    headers: { cookie, origin: site },
  });
const recover = (cookie, id = requestId) =>
  fetch(api + "?recover=" + id, { method: "POST", headers: { cookie, origin } });
const get = (cookie, file = false) =>
  fetch(path + (file ? "&file=1" : ""), { headers: { cookie } });
try {
  await start();
  const alice = await session(),
    bob = await session();
  assert.notEqual(alice, bob);
  assert.equal((await post(alice, "https://example.org")).status, 403);
  // A different checkout can serve the same local URL with no record of this ID.
  assert.equal((await recover(alice)).status, 404);
  assert.equal((await get(alice)).status, 404);
  const lost = await post(alice);
  assert.equal(lost.status, 503);
  assert.equal((await lost.json()).id, requestId);
  await stop();
  const worker = new DatabaseSync(join(state, "worker.sqlite"));
  const receipts = () => worker.prepare("SELECT * FROM receipts").all();
  assert.equal(receipts().length, 1);
  assert.equal(receipts()[0].month, "2026-12");
  const run = receipts()[0].run;
  await start();
  const link = path + "&receipt=1";
  const reopen = (cookie) => fetch(link, { headers: { cookie } });
  assert.equal((await reopen(bob)).status, 404);
  assert.equal((await reopen("")).status, 404);
  const list = await (await fetch(api, { headers: { cookie: alice } })).json();
  assert.deepEqual(await (await reopen(alice)).json(), list);
  assert.ok(Number.isSafeInteger(list.exports[0].created));
  assert.equal(list.exports[0].month, "2026-12");
  assert.deepEqual(
    list.exports.map(({ id, run }) => ({ id, run })),
    [{ id: requestId, run: null }],
  );
  assert.equal((await post(bob)).status, 404);
  assert.equal((await get(bob, true)).status, 404);
  assert.equal((await get(alice)).status, 409);
  assert.equal((await recover(bob)).status, 404);
  const saved = await recover(alice);
  assert.equal(saved.status, 202);
  assert.equal((await saved.json()).run, run);
  assert.equal((await recover(alice)).status, 200);
  assert.equal((await post(alice)).status, 200);
  assert.equal(receipts().length, 1);
  assert.equal((await get(bob)).status, 404);
  assert.equal((await get(bob, true)).status, 404);
  assert.equal((await get("")).status, 404);
  assert.deepEqual(await (await get(alice)).json(), { status: "queued", run });
  assert.equal((await get(alice, true)).status, 409);
  assert.equal(receipts()[0].writes, 0);
  // Restart with processing enabled. No second submit is needed.
  await stop();
  paused = false;
  await start();
  const reopened = await (await reopen(alice)).json();
  assert.deepEqual(reopened.exports, [{ ...list.exports[0], run }]);
  let status;
  for (let i = 0; i < 100; i++) {
    status = await (await get(alice)).json();
    if (status.status !== "queued") break;
    await delay(100);
  }
  assert.equal(receipts().length, 1);
  assert.equal(receipts()[0].writes, 1);
  assert.equal((await get(bob, true)).status, 404);
  assert.deepEqual(status, { status: "succeeded", run });
  const download = await get(alice, true);
  assert.equal(download.status, 200);
  assert.match(download.headers.get("cache-control"), /private, no-store/);
  assert.match(download.headers.get("content-disposition"), /^attachment/);
  const bytes = Buffer.from(await download.arrayBuffer());
  assert.equal(bytes.length, 4107);
  assert.equal(
    hash("sha256", bytes),
    "af83400041b18217f6180f7f7c886cc4188e27b63c2942a714d3cad61097e6a5",
  );
  const verifiedMs = Math.round(performance.now() - started);
  worker.prepare("UPDATE receipts SET bytes=?").run(Buffer.alloc(bytes.length));
  assert.equal((await get(alice, true)).status, 502);
  worker.close();
  console.log(
    JSON.stringify({
      fixture: "local",
      workerWrites: 1,
      processRestarts: 4,
      pendingDownloadStatus: 409,
      lostResponseRecovered: true,
      verifiedMs,
      bytes: bytes.length,
      otherSessionStatus: 404,
      corruptedStatus: 502,
    }),
  );
} finally {
  await stop();
  await rm(state, { recursive: true, force: true });
}
