// Create a separate local project from a clean starter checkout. Never scan user files.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { sdk, entry } from "./verify-sdk.mjs";

const base = resolve(import.meta.dirname, "..");
const target = process.argv[2];
if (process.argv.length !== 3 || !target || target.startsWith("-")) {
  console.error("Usage: node registry/create.mjs ../private-export-registry");
  process.exit(1);
}
// Resolve the parent first so that a symlink cannot point back inside the starter.
const requested = resolve(target);
const dest = join(realpathSync(dirname(requested)), basename(requested));
assert(
  dest !== base && !dest.startsWith(base + sep),
  "Choose a new directory outside the starter",
);
const read = (name) => readFileSync(join(base, name), "utf8");
const app = JSON.parse(read("package.json"));
const lock = JSON.parse(read("package-lock.json"));
const old = "@primitivesystems/sdk";
const cli = "@primitivesystems/cli";
const packages = lock.packages;
assert.equal(lock.lockfileVersion, 3);
const name = "primitive-nextjs-registry-export";
lock.name = name;
for (const root of [app, packages[""]]) {
  root.name = name;
  assert.equal(
    root.dependencies[old],
    "https://primitivesystems.dev/releases/0.2.0/primitivesystems-sdk-0.2.0.tgz",
  );
  assert.equal(
    root.devDependencies[cli],
    "https://primitivesystems.dev/releases/0.2.0/primitivesystems-cli-0.2.0.tgz",
  );
  delete root.dependencies[old];
  delete root.devDependencies[cli];
  delete root.devDependencies.esbuild;
  root.dependencies[sdk] = entry.version;
}
for (const name of Object.keys(packages)) {
  if (
    name === "node_modules/" + old ||
    name === "node_modules/" + cli ||
    name === "node_modules/esbuild" ||
    name.startsWith("node_modules/@esbuild/")
  )
    delete packages[name];
}
packages["node_modules/" + sdk] = entry;
for (const [name, row] of Object.entries(packages)) {
  if (!name) continue;
  assert.ok(
    row.resolved.startsWith("https://registry.npmjs.org/") &&
      row.integrity.startsWith("sha512-"),
  );
}
app.scripts = {
  build: app.scripts.build,
  start: app.scripts.start,
  worker: app.scripts.worker,
  test: app.scripts.test,
  dev: "node dev.mjs",
  check: "node verify-sdk.mjs && npm run build && npm test",
};

const files = new Map();
for (const name of [
  ".gitignore",
  ".nvmrc",
  "LICENSE",
  "dev.mjs",
  "worker.mjs",
  "verify.mjs",
  "reader.test.mjs",
  "tsconfig.json",
  "jobs/report.json",
  "app/layout.tsx",
  "app/page.tsx",
  "sales/subtotal.mjs",
  "app/export-client.ts",
  "app/observe-export.ts",
  "app/style.css",
])
  files.set(name, read(name));
for (const name of [
  "app/api/exports/route.ts",
  "app/export-status.ts",
  "jobs/report.ts",
  "next.config.mjs",
]) {
  const text = read(name);
  assert.equal(text.split(old).length, 2);
  files.set(name, text.replace(old, sdk));
}
files.set("README.md", read("registry/README.md"));
files.set("verify-sdk.mjs", read("registry/verify-sdk.mjs"));
files.set("package.json", JSON.stringify(app, null, 2) + "\n");
files.set("package-lock.json", JSON.stringify(lock, null, 2) + "\n");
mkdirSync(dest, { mode: 0o700 }); // refuse an existing directory
for (const [name, text] of files) {
  const file = join(dest, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, { flag: "wx", mode: 0o600 });
}
console.log("Created registry demo in", dest);
