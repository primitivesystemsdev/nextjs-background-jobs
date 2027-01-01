import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { salesRecord } from "./handlers.mts";

if (isMainThread) {
  test("check one approved sales request", { timeout: 30_000 }, async t => {
    const { input, expected } = JSON.parse(
      readFileSync(new URL("./case.json", import.meta.url), "utf8"),
    );
    assert.notEqual(expected, undefined, "Add a known answer to case.json");
    const record = salesRecord("trial", { ...input, owner: "demo" });
    const body = record.input.toString("utf8");
    assert.deepEqual(JSON.parse(body), input);

    const worker = new Worker(new URL(import.meta.url), { workerData: body, env: {} });
    t.after(() => worker.terminate());
    const replies = [];
    worker.on("message", reply => replies.push(reply));
    const [code] = await once(worker, "exit");
    assert.equal(code, 0);
    assert.deepEqual(replies, [expected]);
  });
} else {
  const { buildReport } = await import("./report.ts");
  parentPort.postMessage(await buildReport(JSON.parse(workerData)));
}
