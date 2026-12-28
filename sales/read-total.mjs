import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Server only. Supply a fresh access check on every lookup, including the
// second check after the generated handler verifies the result.
export async function readTotal(lookup) {
  const unknown = "Total unconfirmed. Check the original worker and input.";
  try {
    // Keep the generated client beside its worker on disk after a Next build.
    const url = pathToFileURL(resolve("first-job-sales/route.mjs"));
    const { createJobHandler } = await import(
      /* webpackIgnore: true */ /* turbopackIgnore: true */ url.href
    );
    const handle = createJobHandler({
      lookup: () => lookup(),
      selectResult(value) {
        const cents = value?.totalCents;
        if (!Number.isSafeInteger(cents) || cents < 0) throw Error("Invalid total");
        return cents;
      },
    });
    // In-process GET only. No network request, submission or calculation.
    const response = await handle(new Request("http://localhost/sales-total"));
    if (response.status === 202) return "Pending. Check again later.";
    if (response.status === 404) return "Report unavailable.";
    if (response.status === 409) return "Different input or job. Check the original request.";
    if (response.status !== 200) return unknown;
    const { result } = await response.json();
    return `Total: ${result} cents`;
  } catch {
    return unknown;
  }
}

// Local synthetic data only. Anyone who can open the demo sees this total.
export async function sampleRecord() {
  return { key: "sales-1", input: await readFile("sales/sample.json") };
}

if (import.meta.main) readTotal(sampleRecord).then(console.log);
