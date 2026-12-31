// Browser client. Keep the original invoice with its session. Never guess a GET URL.
type Invoice = { id: string; cents: readonly number[] };
type Check =
  | { status: "pending" | "succeeded"; statusUrl: string }
  | { status: "conflict" | "unknown" };

export async function confirmInvoice(invoice: Invoice, send = fetch): Promise<Check> {
  const expected = "/invoices/" + invoice.id;
  const controller = new AbortController();
  async function read(): Promise<Check> {
    const response = await send("/invoices/requests/confirm", {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(invoice),
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
    });
    const data = await response.json();
    if (response.status === 409 && data?.error === "id_conflict") return { status: "conflict" };
    if (response.status === 200 && data?.statusUrl === expected &&
        (data.status === "pending" || data.status === "succeeded")) {
      return { status: data.status, statusUrl: expected };
    }
    return { status: "unknown" };
  }

  // Bound both headers and JSON, even if a custom fetch ignores cancellation.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<Check>(resolve => {
    timer = setTimeout(() => {
      resolve({ status: "unknown" });
      controller.abort();
    }, 10_000);
  });
  try {
    return await Promise.race([read(), deadline]);
  } catch {
    // A lost or unreadable reply does not mean the original request failed.
    return { status: "unknown" };
  } finally {
    clearTimeout(timer);
  }
}
