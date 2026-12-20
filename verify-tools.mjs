// Verify the signed public release before running any installed package.
import { hash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const digest =
  "1b427bcc604eaf585d7ea76c355a216f274c3af99cfdc3ef65082bf3a211c3bc";
const publisher =
  "ea10287c1475b421f1f7a15973ebc8d092d7bb0d830e6f157daa1162b2152839";
const response = await fetch(
  "https://primitivesystems.dev/releases/0.2.0/verify.mjs",
  {
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  },
);
if (!response.ok) throw Error("Cannot retrieve release verifier");
const bytes = Buffer.from(await response.arrayBuffer());
if (hash("sha256", bytes) !== digest)
  throw Error("Unexpected release verifier");
const dir = await mkdtemp(join(tmpdir(), "verify-tools-"));
try {
  const file = join(dir, "verify.mjs");
  await writeFile(file, bytes, { flag: "wx" });
  const result = JSON.parse(
    execFileSync(
      process.execPath,
      [file, "lock", "0.2.0", publisher, "package-lock.json"],
      { encoding: "utf8", timeout: 60000 },
    ),
  );
  if (result.status !== "verified") throw Error("Unverified installation");
  console.log("Verified SDK and CLI", result.version, result.publisher);
} finally {
  await rm(dir, { recursive: true, force: true });
}
