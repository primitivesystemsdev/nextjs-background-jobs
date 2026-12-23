export type Item = {
  id: string;
  run: string | null;
  created: number;
  rejected: number;
};

export const api = "/api/exports";

export async function recentExports(signal?: AbortSignal): Promise<Item[]> {
  const response = await fetch(api, { cache: "no-store", signal });
  if (!response.ok) throw Error("Open the demo on http://127.0.0.1:4470.");
  const items = (await response.json()).exports;
  if (!Array.isArray(items)) throw Error("Could not read recent exports.");
  return items;
}

export async function submitExport(id: string) {
  let receipt = "";
  let problem = "";
  try {
    const sent = performance.now();
    const result = await fetch(api + "?id=" + id, { method: "POST" });
    const data = await result.json();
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
