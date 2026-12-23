"use client";

import { useEffect, useState } from "react";
import { exportStatus } from "./export-status";

type Item = {
  id: string;
  run: string | null;
  created: number;
  rejected: number;
};
const api = "/api/exports";

function Result({ id }: { id: string }) {
  const [state, setState] = useState<ReturnType<typeof exportStatus> | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);
  const url = api + "?id=" + id;
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const r = await fetch(url, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!r.ok) throw Error();
        const { status } = await r.json();
        if (controller.signal.aborted) return;
        const next = exportStatus(status);
        setState(next);
        if (next.action === "poll") timer = setTimeout(poll, 950);
      } catch {
        if (!controller.signal.aborted) setState(exportStatus(null));
      }
    }
    poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [url, attempt]);

  if (state?.action === "download")
    return <a href={url + "&file=1"}>{state.label}</a>;
  if (state?.action === "check")
    return (
      <button
        className="retry"
        onClick={() => {
          setState(null);
          setAttempt((n) => n + 1);
        }}
      >
        {state.label}
      </button>
    );
  return <span role="status">{state?.label ?? "Checking…"}</span>;
}

export default function Page() {
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState("");
  async function load() {
    const response = await fetch(api, { cache: "no-store" });
    if (!response.ok) throw Error("Open the demo on http://127.0.0.1:4470.");
    setItems((await response.json()).exports);
    setReady(true);
  }
  useEffect(() => {
    load()
      .catch((e) => setNotice(e.message))
      .finally(() => setBusy(false));
  }, []);
  async function submit(id: string) {
    setBusy(true);
    try {
      const sent = performance.now();
      const result = await fetch(api + "?id=" + id, { method: "POST" });
      const data = await result.json();
      const elapsed = Math.round(performance.now() - sent);
      setNotice(
        result.ok
          ? `Receipt saved. HTTP ${result.status} in ${elapsed} ms. You can close this tab and return later.`
          : data.error || "Check the local worker and retry.",
      );
      await load();
    } catch {
      setNotice(
        "Reload to check for a receipt before starting another export.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main>
      <header>
        <strong>Primitive</strong>
        <span>Local worker</span>
      </header>
      <section className="intro">
        <div>
          <h1>November sales</h1>
          <p>
            Export 200 sample batches in the background. Only this browser
            session can collect the file.
          </p>
          <button
            disabled={busy || !ready}
            onClick={() => submit(crypto.randomUUID())}
          >
            {busy ? "Connecting…" : "Generate CSV"}
          </button>
        </div>
        <figure>
          <figcaption>
            report.csv <span>First 3 rows</span>
          </figcaption>
          <table>
            <thead>
              <tr>
                <th>account_id</th>
                <th>month</th>
                <th>batch</th>
                <th>subtotal_cents</th>
              </tr>
            </thead>
            <tbody>
              {[1, 2, 3].map((i) => (
                <tr key={i}>
                  <td>demo</td>
                  <td>2026-11</td>
                  <td>{i}</td>
                  <td>{i * 47 + 14}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </figure>
      </section>
      <p role="status">{notice}</p>
      <section>
        <h2>Recent exports</h2>
        {!items.length && ready && (
          <p className="empty">Your last ten requests will appear here.</p>
        )}
        {items.map((item) => (
          <article key={item.id}>
            <div>
              <b>
                {item.run
                  ? "report.csv"
                  : item.rejected
                    ? "Request rejected"
                    : "Confirmation missing"}
              </b>
              <code>
                {new Date(item.created).toLocaleTimeString()} ·{" "}
                {item.id.slice(0, 8)}
              </code>
            </div>
            {item.run ? (
              <Result id={item.id} />
            ) : item.rejected ? (
              <span>Check the local demo input.</span>
            ) : (
              <button
                className="retry"
                disabled={busy}
                onClick={() => submit(item.id)}
              >
                Recover request
              </button>
            )}
          </article>
        ))}
      </section>
      <footer>
        <span>Local SQLite demo. No hosted jobs or charges.</span>
        <a href="https://primitivesystems.dev/examples/nextjs-csv">
          Integration guide
        </a>
      </footer>
    </main>
  );
}
