// Run with node --test snapshot.test.mjs before installing anything.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildReport } from "./sales/report.ts";
import { subtotalCents } from "./sales/subtotal.mjs";

function snapshot(total) {
  return Array.from({ length: total }, (_, i) => {
    const batch = i + 1;
    return ["demo", "2026-11", batch, ((batch * 47 + 13) % 997) + 1];
  });
}

// Only these generated fields are safe to join without CSV quoting.
function csv(rows) {
  return (
    "account_id,month,batch,subtotal_cents\n" +
    rows.map((row) => row.join(",") + "\n").join("")
  );
}

test("reject a repeated page despite 200 rows and 4,107 bytes", () => {
  // Capture the expected order before paging through the snapshot.
  const source = snapshot(200);
  const expected = hash("sha256", csv(source));
  assert.equal(
    expected,
    "a1e1d2a5788c23148cd3930e70b642c2d6afdb9bd4b43159907876879cd99ace",
  );

  const pages = [];
  for (let i = 0; i < source.length; i += 25) {
    pages.push(source.slice(i, i + 25));
  }
  function matchesSnapshot(delivered) {
    const rows = delivered.flat();
    const file = csv(rows);
    assert.equal(rows.length, source.length);
    assert.equal(Buffer.byteLength(file), 4107);
    return hash("sha256", file) === expected;
  }

  assert.equal(matchesSnapshot(pages), true);
  // A stale cursor returns batches 151–175 again in place of 176–200.
  assert.equal(matchesSnapshot([...pages.slice(0, -1), pages.at(-2)]), false);
});

test("total the full sales snapshot, including batches outside the preview", () => {
  const input = JSON.parse(
    readFileSync(new URL("./sales/sample.json", import.meta.url), "utf8"),
  );
  assert.equal(input.batches, 200);
  // Use the same independent rows as the CSV digest test.
  const amounts = snapshot(200).map(([, , batch, cents]) => {
    assert.equal(subtotalCents(batch), cents);
    return cents;
  });
  assert.deepEqual(buildReport({ batches: 3 }), { totalCents: 324 });
  const result = buildReport(input);
  assert.deepEqual(result, { totalCents: 97059 });
  assert.equal(result.totalCents, amounts.reduce((a, b) => a + b, 0));
  for (const batches of [0, 1.5, 201, "200"]) {
    assert.throws(() => buildReport({ batches }), /batches/);
  }
});

function nextStep(page, total, queueAbove) {
  if (!Number.isSafeInteger(total) || total < page.length) return "refresh total";
  if (total > queueAbove) return "queue";
  return total === page.length ? "ready" : "fetch remaining pages";
}

test("choose when to queue using the filtered total, then size the input", () => {
  const queueAbove = 10_000; // Example app policy only.
  const page = snapshot(25);
  assert.equal(nextStep(page, undefined, queueAbove), "refresh total");
  assert.equal(nextStep(page, 24, queueAbove), "refresh total");
  assert.equal(nextStep(page, 25, queueAbove), "ready");

  for (const [total, expected] of [
    [10_000, "fetch remaining pages"],
    [10_001, "queue"],
  ]) {
    const step = nextStep(page, total, queueAbove);
    assert.equal(step, expected);

    // Hypothetical job that needs every row. The demo generates its own.
    const rows = snapshot(total);
    const bytes = Buffer.byteLength(JSON.stringify({ rows }));
    const limit = 256 * 1024;
    assert.ok(Buffer.byteLength(csv(rows)) < limit);
    assert.ok(bytes > limit);
    console.log(`${total} rows, ${step}, ${bytes} JSON bytes. Keep rows in the app.`);
  }
});
