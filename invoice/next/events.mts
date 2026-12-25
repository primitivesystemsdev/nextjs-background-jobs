import { invoiceRoute } from "./adapter.mts";

const invoicePath = /^\/invoices\/[a-z0-9][a-z0-9-]{0,63}$/;

// Optional SSE hints. The browser still GETs the result as JSON after "ready".
export function invoiceEvents(currentOwner: () => Promise<string | null | undefined>) {
  const route = invoiceRoute(currentOwner);

  return async function handle(request: Request): Promise<Response> {
    if (request.method !== "GET") return route(request);
    if (request.headers.get("accept")?.trim() !== "text/event-stream") {
      const response = await route(request);
      response.headers.append("Vary", "Accept");
      return response;
    }
    // Slicing off the origin keeps any query, even a bare "?", so the pattern rejects it.
    const path = request.url.slice(new URL(request.url).origin.length);
    if (!invoicePath.test(path)) return empty(404);
    if (request.signal.aborted) return empty(503);

    // Pin the first owner. Every read looks up the session again and rejects a change.
    let open = true;
    let owner: string | null | undefined;
    const read = invoiceRoute(async () => {
      const current = await currentOwner();
      if (!open || request.signal.aborted) return null;
      owner ??= current;
      return current === owner ? current : null;
    });

    // Returns 202 for pending, 200 for ready or an error status. Never rejects.
    async function check(): Promise<number> {
      try {
        const response = await read(request);
        if (response.status >= 400) return response.status;
        const data = await response.json();
        if (response.status === 202 && data?.status === "pending") return 202;
        if (response.status === 200 && data?.status === "succeeded" &&
            Number.isSafeInteger(data.result?.count) &&
            Number.isSafeInteger(data.result?.total)) return 200;
      } catch {
        // An unreadable reply is a failed check.
      }
      return 503;
    }

    let poll: ReturnType<typeof setTimeout> | undefined;
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    let endFirstCheck!: (status: number) => void;
    const ended = new Promise<number>(resolve => { endFirstCheck = resolve; });
    const body = new ReadableStream<Uint8Array>({
      start(controller) { stream = controller; },
      cancel: release,
    });

    function release() {
      open = false;
      clearTimeout(poll);
      clearTimeout(deadline);
      request.signal.removeEventListener("abort", abort);
      endFirstCheck(503);
    }
    function send(state: "pending" | "ready" | "stop") {
      if (open) stream.enqueue(new TextEncoder().encode(`data: ${state}\n\n`));
    }
    function finish(state?: "ready" | "stop") {
      if (!open) return;
      if (state) send(state);
      release();
      stream.close();
    }
    // Schedule the next check only after the last one ends, so checks never overlap.
    function next(status: number) {
      if (!open) return;
      if (status === 200) finish("ready");
      else if (status !== 202) finish("stop");
      else poll = setTimeout(async () => next(await check()), 2_000);
    }

    // The deadline and abort also cover the first check.
    const abort = () => finish();
    const deadline = setTimeout(() => finish("stop"), 15_000);
    request.signal.addEventListener("abort", abort, { once: true });

    const first = await Promise.race([check(), ended]);
    if (!open) return empty(503);
    if (first !== 200 && first !== 202) {
      finish();
      return empty(first);
    }
    if (first === 202) send("pending");
    next(first);
    return new Response(body, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store, no-transform",
        "Vary": "Accept",
        "X-Accel-Buffering": "no",
      },
    });
  };
}

function empty(status: number): Response {
  return new Response(null, {
    status, headers: { "Cache-Control": "no-store", "Vary": "Accept" },
  });
}
