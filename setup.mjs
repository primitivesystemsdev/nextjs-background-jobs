// Start from a reviewed checkout. Only Node built-ins run before installation.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";

const args = process.argv.slice(2);
const checkOnly = args.length === 1 && args[0] === "--check";
if (args.length && !checkOnly) {
  console.error("Usage: node setup.mjs [--check]");
  process.exit(1);
}

const [major, minor] = process.versions.node.split(".").map(Number);
if (
  major !== 24 || minor < 20 ||
  !["darwin", "linux"].includes(process.platform)
) {
  console.error("Use Node 24.20+ on the 24.x line with npm 11 on macOS or Linux.");
  process.exit(1);
}

function npm(...args) {
  const result = spawnSync("npm", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      npm_config_ignore_scripts: "true",
    },
  });
  if (result.error || result.status !== 0) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.error) console.error(result.error.message);
    console.error("Stopped at npm " + args.join(" ") + ". The demo did not start.");
    process.exit(result.status || 1);
  }
  return result.stdout.trim();
}

// npm ci replaces node_modules. Never target a containing workspace.
if (
  realpathSync(".") !== import.meta.dirname ||
  realpathSync(npm("prefix")) !== import.meta.dirname
) {
  console.error("Run setup from the standalone starter root, outside npm workspaces.");
  process.exit(1);
}
if (!npm("--version").startsWith("11.")) {
  console.error("Use npm 11 for the signed starter. With npm 12, see registry/README.md.");
  process.exit(1);
}

console.log("1/2 Installing locked dependencies with package scripts disabled…");
npm("ci", "--ignore-scripts", "--no-audit", "--no-fund");
console.log("2/2 Checking the signed SDK and CLI, job, Next.js build and recovery…");
const output = npm("run", "check").split(/\r?\n/);
const release = output.find((line) => line.startsWith("Verified SDK and CLI "));
const report = output.find((line) => line.startsWith('{"fixture":"local",'));
if (!release || !report) {
  console.error("Missing signed verification or recovery evidence. Check npm run check.");
  process.exit(1);
}
console.log(release);
console.log(report);
console.log("Recovered the CSV after a lost reply. A second session was denied.");
if (!checkOnly) {
  const { serve } = await import("./dev.mjs");
  serve("start");
  console.log("When ready, open http://127.0.0.1:4470 and choose Generate CSV.");
  console.log("Stop with Ctrl+C. For live edits, run npm run dev.");
}
