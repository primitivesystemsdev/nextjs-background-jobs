"use client";

import { useEffect, useState } from "react";
import { subtotalCents } from "../sales/subtotal.mjs";
import { exportStatus } from "./export-status";
import { api, recentExports, submitExport, type Item } from "./export-client";
import { observeExport } from "./observe-export";

const requestLink = (id: string) => "/?request=" + encodeURIComponent(id);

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
  const [view, setView] = useState<{ before?: string }>({});
  const { before } = view;
  const [selected, setSelected] = useState<string | null>(null);
  const [{ items, older }, setPage] = useState<{
    items: Item[] | null;
    older?: string;
  }>({ items: null });
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const request = new URLSearchParams(location.search).get("request");
    setSelected(request);
    recentExports(controller.signal, request === null ? view.before : { request })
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
  }, [view]);
  function browse(cursor?: string) {
    setBusy(true);
    setNotice("");
    setPage({ items: null });
    setView({ before: cursor });
  }
  // Back can restore an old Recover button after the request has succeeded.
  // Recheck the same page without interrupting a submission or repeating it.
  useEffect(() => {
    if (busy) return;
    function restore(event: PageTransitionEvent) {
      if (event.persisted) browse(before);
    }
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, [before, busy]);
  async function submit(id: string, mode: "new" | "recover") {
    // Keep the exact lookup in browser history even if the reply never arrives.
    window.history.replaceState(null, "", requestLink(id));
    setSelected(id);
    setBusy(true);
    setNotice("Waiting for the receipt…");
    setPage({ items: null });
    const next = await submitExport(id, mode, { request: id }, month);
    setPage(next);
    setNotice(next.notice);
    setBusy(false);
  }
  const preview = !items
    ? undefined
    : selected === null
      ? month
      : items[0]?.month;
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
          {items && !before && selected === null && (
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
          {selected !== null ? (
            <a href="/">Latest exports</a>
          ) : before ? (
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
        <figure hidden={!preview}>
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
                  <td>{preview}</td>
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
        <h2>
          {selected !== null
            ? "Export request"
            : before
              ? "Earlier exports"
              : items
                ? "Recent exports"
                : "Exports"}
        </h2>
        {selected !== null && !items && !busy && (
          <a href={requestLink(selected)}>Check this request again</a>
        )}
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
                {selected === null ? (
                  <a href={requestLink(item.id)}>Open {item.id.slice(0, 8)}</a>
                ) : (
                  item.id.slice(0, 8)
                )}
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
