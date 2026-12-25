import assert from "node:assert/strict";
import { test } from "node:test";
import { watchInvoice } from "./watch.mts";

const origin = "https://app.test";

// node --test isolates this file's globals in a child process. Each test installs fresh fakes.
function start(t, { url = "/invoices/november", setupError } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sources = [];
  const seen = [];
  globalThis.window = { location: { origin } };
  globalThis.EventSource = class {
    closed = 0;
    constructor(sourceUrl) {
      if (setupError) throw setupError;
      this.url = sourceUrl;
      sources.push(this);
    }
    close() {
      this.closed += 1;
    }
  };
  const cleanup = watchInvoice(url, (status) => seen.push(status));
  const [source] = sources;
  const send = (data, from = origin) => source.onmessage({ data, origin: from });

  // Late events, the deadline and repeated cleanup must all be ignored.
  const assertSettled = (expected) => {
    assert.deepEqual(seen, expected);
    if (source) {
      send("pending");
      send("ready");
      source.onerror();
    }
    t.mock.timers.tick(20_000);
    cleanup();
    cleanup();
    assert.deepEqual(seen, expected);
    if (source) assert.equal(source.closed, 1);
  };
  return { sources, source, seen, send, cleanup, assertSettled };
}

test("opens one same-origin stream for a 64-character ID", (t) => {
  const url = `/invoices/${"a".repeat(64)}`;
  const { sources, seen, cleanup } = start(t, { url });
  assert.deepEqual(sources.map((source) => source.url), [origin + url]);
  assert.deepEqual(seen, []);
  cleanup();
});

for (const url of [
  "/invoices/",
  `/invoices/${"a".repeat(65)}`,
  "/invoices/-a",
  "/invoices/a#b",
  "/invoices/../a",
  "/invoices/a%2Fb",
  "/invoices/a\n",
  "/invoices/a?x=1",
  `${origin}/invoices/a`,
  "//other.test/invoices/a",
  null,
  ["/invoices/a"], // Coerces to a valid path.
]) {
  test(`rejects ${JSON.stringify(url)} without connecting`, (t) => {
    const { sources, assertSettled } = start(t, { url });
    assert.equal(sources.length, 0);
    assertSettled(["stop"]);
  });
}

test("reports pending, then ready, and closes", (t) => {
  const { source, seen, send, assertSettled } = start(t);
  send("pending");
  assert.deepEqual(seen, ["pending"]);
  assert.equal(source.closed, 0);
  send("ready");
  assertSettled(["pending", "ready"]);
});

for (const [name, data, from] of [
  ["terminal stop", "stop"],
  ["unknown data", "done"],
  ["nonstring data", ["ready"]],
  ["another origin", "ready", "https://other.test"],
]) {
  test(`stops on ${name}`, (t) => {
    const { send, assertSettled } = start(t);
    send(data, from);
    assertSettled(["stop"]);
  });
}

test("caller cleanup closes without notifying", (t) => {
  const { cleanup, assertSettled } = start(t);
  cleanup();
  assertSettled([]);
});

test("stops once when EventSource setup throws", (t) => {
  const { assertSettled } = start(t, { setupError: new Error("blocked") });
  assertSettled(["stop"]);
});

test("stops on the first browser error", (t) => {
  const { source, assertSettled } = start(t);
  source.onerror();
  assertSettled(["stop"]);
});

test("stops at 20 seconds, even after pending", (t) => {
  const { source, seen, send, assertSettled } = start(t);
  t.mock.timers.tick(10_000);
  send("pending");
  t.mock.timers.tick(9_999);
  assert.deepEqual(seen, ["pending"]);
  assert.equal(source.closed, 0);
  t.mock.timers.tick(1);
  assertSettled(["pending", "stop"]);
});
