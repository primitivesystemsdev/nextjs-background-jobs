export type Item = {
  id: string;
  run: string | null;
  created: number;
  rejected: number;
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

export function recentExports(signal?: AbortSignal): Promise<Item[]> {
  return readReply(async (readSignal) => {
    const response = await fetch(api, { cache: "no-store", signal: readSignal });
    if (!response.ok) throw Error("Open the demo on http://127.0.0.1:4470.");
    const items = (await response.json()).exports;
    if (!Array.isArray(items)) throw Error("Could not read recent exports.");
    return items;
  }, signal);
}

export async function submitExport(id: string, mode: "new" | "recover" = "new") {
  // Omit id on recovery so an older route cannot start a new export either.
  const url = api + (mode === "recover" ? "?recover=" : "?id=") + id;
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
  const items = await recentExports().catch(() => null);
  if (!items)
    return {
      items: null,
      notice: receipt
        ? receipt + " Reload to see your exports."
        : "Could not check for a receipt. Reload before starting another export.",
    };

  const saved = items.find((item) => item.id === id);
  if (!saved)
    return {
      items: null,
      notice:
        "No matching request in this session’s last ten exports. Check the original browser before starting another.",
    };
  if (saved.run)
    return {
      items,
      notice: receipt
        ? receipt + " You can close this tab and return later."
        : `Found your saved receipt. See ${id.slice(0, 8)} in Recent exports.`,
    };
  return {
    items,
    notice: saved.rejected
      ? "Request rejected. Check the local demo input."
      : problem || "No receipt yet. Use Recover request for this export.",
  };
}
