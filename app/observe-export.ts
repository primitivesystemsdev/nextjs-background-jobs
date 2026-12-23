import type { exportStatus } from "./export-status";

type State = ReturnType<typeof exportStatus>;

// Milliseconds. Adjust these to your service's limits.
const quickWindow = 2_000;
const quickDelay = 500;
const longestDelay = 10_000;
const readTimeout = 10_000;

// Read one export while the page is visible, until its status needs no polling.
// Returns a cleanup function. Call again for a manual retry.
export function observeExport(
  url: string,
  parse: typeof exportStatus,
  show: (state: State) => void,
) {
  let request: AbortController | undefined;
  // One timer holds the deadline during a read, then the wait before the next.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let quickUntil = 0;
  let delay = quickDelay;

  async function read() {
    const current = new AbortController();
    request = current;
    quickUntil ||= performance.now() + quickWindow;
    timer = setTimeout(() => current.abort(), readTimeout);
    let state: State = parse(null);
    try {
      const response = await fetch(url, {
        signal: current.signal,
        cache: "no-store",
        redirect: "error",
      });
      if (response.ok) state = parse((await response.json()).status);
      else void response.body?.cancel().catch(() => {});
    } catch {
      // A failed or timed out read leaves the manual check in place.
    }
    // The page was hidden or the observer stopped during this read.
    if (request !== current) return;

    clearTimeout(timer);
    if (current.signal.aborted) state = parse(null);
    if (state.action === "poll") {
      delay =
        performance.now() < quickUntil
          ? quickDelay
          : Math.min(delay * 2, longestDelay);
      timer = setTimeout(read, delay);
    } else stop();
    show(state);
  }

  function pause() {
    request?.abort();
    request = undefined;
    clearTimeout(timer);
  }

  function resume() {
    pause();
    if (document.visibilityState === "visible") read();
  }

  function stop() {
    document.removeEventListener("visibilitychange", resume);
    pause();
  }

  document.addEventListener("visibilitychange", resume);
  resume();
  return stop;
}
