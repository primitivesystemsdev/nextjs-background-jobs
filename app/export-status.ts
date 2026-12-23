import type { Status } from "@primitivesystems/sdk";

const states = {
  queued: { action: "poll", label: "Queued…" },
  starting: { action: "poll", label: "Starting worker…" },
  running: { action: "poll", label: "Preparing file…" },
  retry_wait: { action: "poll", label: "Waiting to retry…" },
  cancel_requested: { action: "poll", label: "Cancelling…" },
  succeeded: { action: "download", label: "Verify and download ↓" },
  failed: { action: "stop", label: "Job failed" },
  cancelled: { action: "stop", label: "Job cancelled" },
  timed_out: { action: "stop", label: "Worker timed out" },
} as const satisfies Record<
  Status,
  { action: "poll" | "download" | "stop"; label: string }
>;

export function exportStatus(value: unknown) {
  if (typeof value === "string" && Object.hasOwn(states, value))
    return states[value as Status];
  return { action: "check", label: "Check again" } as const;
}
