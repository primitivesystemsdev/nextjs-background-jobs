// Standalone synthetic exercise. This file needs only Node 24 built-ins.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker, isMainThread, workerData } from "node:worker_threads";

function publish(file) {
  const db = new DatabaseSync(file);
  try {
    const { month } = db.prepare("SELECT month FROM exports WHERE id=1").get();
    let csv = "account_id,month,batch,subtotal_cents\n";
    for (let i = 1; i <= 200; i++) {
      csv += `demo,${month},${i},${((i * 47 + 13) % 997) + 1}\n`;
    }
    // A redelivered job can calculate twice. Only one attempt publishes.
    db.prepare(
      "UPDATE exports SET csv=?, writes=writes+1 WHERE id=1 AND csv IS NULL",
    ).run(csv);
  } finally {
    db.close();
  }
}

async function demo() {
  const dir = mkdtempSync(join(tmpdir(), "first-export-"));
  const file = join(dir, "exports.sqlite");
  try {
    const app = new DatabaseSync(file);
    try {
      app.exec(`CREATE TABLE exports (
        id INTEGER PRIMARY KEY, owner TEXT, month TEXT, csv TEXT, writes INTEGER DEFAULT 0
      );
      INSERT INTO exports (id, owner, month) VALUES (1, 'alice', '2026-11')`);
      const pending = app.prepare("SELECT csv FROM exports WHERE id=1").get();
      assert.equal(pending.csv, null);
      console.log("Request 1 is queued. The worker has not started.");
    } finally {
      app.close();
    }

    // Reopen the saved request from two successive worker threads.
    for (let attempt = 1; attempt <= 2; attempt++) {
      const worker = new Worker(new URL(import.meta.url), {
        workerData: file,
        env: {},
      });
      const [code] = await once(worker, "exit");
      assert.equal(code, 0);
    }

    const reader = new DatabaseSync(file, { readOnly: true });
    try {
      const lookup = reader.prepare(
        "SELECT csv, writes FROM exports WHERE id=? AND owner=?",
      );
      assert.equal(lookup.get(1, "bob"), undefined);
      const { csv, writes } = lookup.get(1, "alice");
      assert.equal(writes, 1);
      assert.equal(Buffer.byteLength(csv), 4107);
      assert.equal(
        hash("sha256", csv),
        "a1e1d2a5788c23148cd3930e70b642c2d6afdb9bd4b43159907876879cd99ace",
      );
      console.log("Two deliveries, one saved CSV, 4107 verified bytes. Second owner denied.");
    } finally {
      reader.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (isMainThread) await demo();
else publish(workerData);
