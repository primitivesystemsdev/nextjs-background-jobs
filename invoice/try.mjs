// Call the handlers in process with the synthetic example. Nothing listens.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { invoiceHandlers } from "./handlers.mts";

const owner = "example-owner";
const id = "example-invoice";
const path = "/api/invoices?id=" + id;
const { GET, POST } = invoiceHandlers(async (_, key) =>
  key === id ? { owner, cents: [50, 75, 125] } : null,
);

const action = process.argv[2];
if (process.argv.length !== 3 || !["request", "work", "read"].includes(action)) {
  console.error("Run node invoice/try.mjs request, work or read from the app root.");
  process.exitCode = 2;
} else {
  try {
    const submit = action === "request";
    const method = submit ? "POST" : "GET";
    const url = "http://localhost" + path;
    let response = await (submit ? POST : GET)(new Request(url, { method }));
    // Only pick up a pending request that matches the approved snapshot.
    if (action === "work" && response.status === 202) {
      // Select the example's ID even if an older job is waiting.
      const key = hash("sha256", JSON.stringify([owner, id]));
      execFileSync(process.execPath,
        ["invoice-worker/first-job/worker.mjs", "work-next", "--id", key],
        { env: {}, stdio: "pipe", timeout: 30_000, killSignal: "SIGKILL" },
      );
      response = await GET(new Request(url));
    }
    const value = await response.json();
    if (submit) assert.equal(response.headers.get("location"), path);
    if (response.status === 202 && action !== "work") assert.deepEqual(value, { status: "pending" });
    else {
      assert.equal(response.status, 200);
      assert.deepEqual(value, submit ? { status: "succeeded" } : { count: 3, total: 250 });
    }
    console.log(response.status, value.status ?? JSON.stringify(value));
  } catch {
    console.error("Check the original queue, generated files and invoice amounts. See invoice/README.md before retrying.");
    process.exitCode = 1;
  }
}
