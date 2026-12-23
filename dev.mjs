// Start the loopback fixture before the web app so the first request can run.
import "./worker.mjs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export function serve(mode) {
  const web = spawn(
    process.execPath,
    [fileURLToPath(import.meta.resolve("next/dist/bin/next")), mode, "-H", "127.0.0.1", "-p", "4470"],
    { stdio: "inherit", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } },
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => web.kill(signal));
  web.once("exit", (code, signal) => {
    // The worker lives in this process and the local receipts remain on disk.
    process.exit(code ?? (signal === "SIGINT" || signal === "SIGTERM" ? 0 : 1));
  });
}

if (import.meta.main) serve("dev");
