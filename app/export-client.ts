export type Item = {
  id: string;
  run: string | null;
  created: number;
  rejected: number;
  month: string;
};

export const api = "/api/exports";

// A response can stall after its headers. Keep the deadline through JSON
// parsing, then give the recovery read its own chance to finish.
async function readReply<T>(
  read: (signal: AbortSignal) => Promise<T>,
  outer?: AbortSignal,
) {
  outer?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  outer?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 10_000);
  try {
    return await read(controller.signal);
  } catch (error) {
    if (controller.signal.aborted && !outer?.aborted)
      throw Error("The app took too long to reply. Reload recent exports.");
    throw error;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", abort);
  }
}

// A list cursor or a single request, even if its run is still unknown.
type Selection = string | { request: string };

export function recentExports(
  signal?: AbortSignal,
  target?: Selection,
): Promise<{ items: Item[]; older?: string }> {
  const url =
    typeof target === "object"
      ? api + "?id=" + encodeURIComponent(target.request) + "&receipt=1"
      : target
        ? api + "?before=" + encodeURIComponent(target)
        : api;
  return readReply(async (readSignal) => {
    const response = await fetch(url, { cache: "no-store", signal: readSignal });
    if (target && response.status === 404)
      throw Error(
        "No matching request here. Reopen the original checkout in the original browser session.",
      );
    if (!response.ok) throw Error("Open the demo on http://127.0.0.1:4470.");
    const { exports: items, older } = await response.json();
    if (
      !Array.isArray(items) ||
      (typeof target === "object" &&
        (items.length !== 1 ||
          items[0]?.id !== target.request ||
          older !== undefined)) ||
      (older !== undefined &&
        (typeof older !== "string" ||
          older !== items.at(-1)?.id ||
          older === target))
    )
      throw Error("Could not read recent exports.");
    return { items, older };
  }, signal);
}

export async function submitExport(
  id: string,
  mode: "new" | "recover" = "new",
  target?: Selection,
  month?: string,
) {
  // The old ?id= route always runs November. Omit id for both a month
  // selection and a recovery so it cannot silently create the wrong job.
  const url =
    mode === "recover"
      ? api + "?recover=" + id
      : month === undefined
        ? api + "?id=" + id
        : api + "?new=" + id + "&month=" + encodeURIComponent(month);
  let receipt = "";
  let problem = "";
  try {
    const sent = performance.now();
    const reply = await readReply(async (signal) => {
      const result = await fetch(url, { method: "POST", signal });
      if (result.status === 401) return null;
      return { result, data: await result.json() };
    });
    // A list read without the demo cookie would start a new, empty session.
    if (!reply)
      return {
        items: null,
        notice:
          "Missing demo session. Check cookies for 127.0.0.1, then reload. Earlier exports stay with their original session.",
      };
    const { result, data } = reply;
    if (mode === "recover" && result.status === 404)
      return {
        items: null,
        notice:
          "Request not found here. Reopen the original checkout in the original browser session.",
      };
    const elapsed = Math.round(performance.now() - sent);
    if (result.ok)
      receipt = `Receipt saved. HTTP ${result.status} in ${elapsed} ms.`;
    else problem = data.error;
  } catch {
    // The app may have committed before the tab lost the response.
  }

  // Read once, even after a lost reply. Only the owner can choose to retry.
  const page = await recentExports(undefined, target).catch(() => null);
  if (!page)
    return {
      items: null,
      notice: receipt
        ? receipt + " Reload to see your exports."
        : "Could not confirm a receipt. Reload before starting another export.",
    };

  const saved = page.items.find((item) => item.id === id);
  if (!saved)
    return {
      items: null,
      notice: `No match for ${id.slice(0, 8)} on this page. Check older exports in the original browser before starting another.`,
    };
  if (mode === "new" && (saved.month ?? "2026-11") !== (month ?? "2026-11"))
    return {
      ...page,
      notice: "This request has a different month. Check the saved export.",
    };
  if (saved.run)
    return {
      ...page,
      notice: receipt
        ? receipt + " You can close this tab and return later."
        : `Found your saved receipt. See ${id.slice(0, 8)} on this page.`,
    };
  return {
    ...page,
    notice: saved.rejected
      ? "Request rejected. Check the local demo input."
      : problem || "No receipt yet. Use Recover request for this export.",
  };
}
