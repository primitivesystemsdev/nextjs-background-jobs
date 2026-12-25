// Browser only. Pass a statusUrl the server just confirmed. This never fetches the result.
type Status = "pending" | "ready" | "stop";

const statusPath = /^\/invoices\/[a-z0-9][a-z0-9-]{0,63}$/;
const deadlineMs = 20_000;

export function watchInvoice(statusUrl: string, notify: (status: Status) => void): () => void {
  let done = false;
  let source: EventSource | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const close = (): void => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    source?.close();
  };
  const finish = (status: "ready" | "stop"): void => {
    if (done) return;
    close();
    notify(status);
  };

  if (typeof statusUrl !== "string" || !statusPath.test(statusUrl)) {
    finish("stop");
    return close;
  }

  try {
    const { origin } = window.location;
    timer = setTimeout(() => finish("stop"), deadlineMs);
    // Resolve against the page origin even if the document sets a different base URL.
    source = new EventSource(origin + statusUrl);
    source.onmessage = (event: MessageEvent<unknown>): void => {
      if (done) return;
      if (event.origin !== origin) finish("stop");
      else if (event.data === "pending") notify("pending");
      else finish(event.data === "ready" ? "ready" : "stop");
    };
    // Closing on the first error prevents EventSource's automatic reconnect.
    source.onerror = (): void => finish("stop");
  } catch {
    finish("stop");
  }
  return close;
}
