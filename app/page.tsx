"use client";

import { useEffect, useState } from "react";
import { subtotalCents } from "../sales/subtotal.mjs";
import { exportStatus } from "./export-status";
import { api, recentExports, submitExport, type Item } from "./export-client";
import { observeExport } from "./observe-export";

function Result({ id }: { id: string }) {
  const [state, setState] = useState<ReturnType<typeof exportStatus> | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);
  const url = api + "?id=" + id;
  // Each manual check starts a new observer and cleans up the last one.
  useEffect(() => observeExport(url, exportStatus, setState), [url, attempt]);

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
  const [month, setMonth] = useState("2026-11");
  const [before, setBefore] = useState<string>();
  const [{ items, older }, setPage] = useState<{
    items: Item[] | null;
    older?: string;
  }>({ items: null });
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    recentExports(controller.signal, before)
      .then((page) => {
        if (!controller.signal.aborted) setPage(page);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setNotice(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [before]);
  function browse(cursor?: string) {
    setBusy(true);
    setNotice("");
    setPage({ items: null });
    setBefore(cursor);
  }
  async function submit(id: string, mode: "new" | "recover") {
    setBusy(true);
    const next = await submitExport(id, mode, before, month);
    setPage(next);
    setNotice(next.notice);
    setBusy(false);
  }
  return (
    <main>
      <header>
        <strong>Primitive</strong>
        <span>Local worker</span>
      </header>
      <section className="intro">
        <div>
          <h1>Monthly sales</h1>
          <p>
            Export 200 sample batches in the background. Only this browser
            session can collect the file.
          </p>
          {!before && (
            <label className="month">
              Report month
              <select
                value={month}
                disabled={busy}
                onChange={(event) => setMonth(event.target.value)}
              >
                <option value="2026-11">November 2026</option>
                <option value="2026-12">December 2026</option>
              </select>
            </label>
          )}
          {before ? (
            <button disabled={busy} onClick={() => browse()}>
              Latest exports
            </button>
          ) : !busy && !items ? (
            <a href="/">Reload recent exports</a>
          ) : (
            <button
              disabled={busy}
              onClick={() => submit(crypto.randomUUID(), "new")}
            >
              {busy ? "Connecting…" : "Generate CSV"}
            </button>
          )}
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
                  <td>{month}</td>
                  <td>{i}</td>
                  <td>{subtotalCents(i)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </figure>
      </section>
      <p role="status">{notice}</p>
      <section>
        <h2>{before ? "Earlier exports" : "Recent exports"}</h2>
        {items?.length === 0 && (
          <p className="empty">No exports on this page.</p>
        )}
        {items?.map((item) => (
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
                {item.month} · {new Date(item.created).toLocaleTimeString()} ·{" "}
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
                onClick={() => submit(item.id, "recover")}
              >
                Recover request
              </button>
            )}
          </article>
        ))}
        {older && (
          <button
            className="retry"
            disabled={busy}
            onClick={() => browse(older)}
          >
            Older exports
          </button>
        )}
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
