// Node built-ins only. Run before importing installed code in the separate demo.
import assert from "node:assert/strict";
import { hash, verify } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [major, minor] = process.versions.node.split(".").map(Number);
assert(major === 24 && minor >= 20, "Use Node 24.20+ on the 24.x line");

export const sdk = "@primitivesystemsdev/sdk";
export const entry = {
  version: "0.2.0",
  resolved:
    "https://registry.npmjs.org/@primitivesystemsdev/sdk/-/sdk-0.2.0.tgz",
  integrity:
    "sha512-+i7UwKxo6esCKA+g3vHZ7noYK5NDcqn6Fmr+ECgDE6hbcFfa4vSZxLVYZIcch13M69FnF4sCflG4TNmoawfYEg==",
  license: "MIT",
  engines: { node: ">=24.20.0 <25" },
};
const publisher =
  "ea10287c1475b421f1f7a15973ebc8d092d7bb0d830e6f157daa1162b2152839";
const channel = "https://primitivesystems.dev/releases";
const sha = (bytes) => hash("sha256", bytes);

async function download(name, limit) {
  const response = await fetch(channel + "/0.2.0/" + name, {
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(response.status, 200);
  const parts = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    assert.ok(size <= limit, "Oversized release metadata");
    parts.push(part);
  }
  return Buffer.concat(parts);
}

if (import.meta.main) {
  const file = (name) => JSON.parse(readFileSync(name, "utf8"));
  const lock = file("package-lock.json").packages;
  assert.equal(file("package.json").dependencies[sdk], entry.version);
  assert.equal(lock[""].dependencies[sdk], entry.version);
  assert.deepEqual(lock["node_modules/" + sdk], entry);
  const [key, bytes, signature] = await Promise.all([
    download("public.der", 44),
    download("manifest.json", 16384),
    download("manifest.sig", 64),
  ]);
  assert.equal(sha(key), publisher);
  assert.ok(
    verify(null, bytes, { key, type: "spki", format: "der" }, signature),
    "Invalid release signature",
  );
  const manifest = JSON.parse(bytes);
  assert.equal(manifest.channel, channel);
  assert.equal(manifest.version, entry.version);
  assert.equal(manifest.packages.sdk, "@primitivesystems/sdk");
  // Only these two files are common to both distributions.
  const expected = {
    "index.mjs": manifest.installed.sdk["index.mjs"],
    "index.d.ts": manifest.installed.sdk["index.d.ts"],
    "package.json":
      "318ccac5058804b7eaecf3b978d6a1b92a549ec1575405722702c34e22636f69",
    "README.md":
      "055f2c0fe68577f833b88bb9d6d10c4a45211f1280e5fb033778f7c1cb24b5e1",
    LICENSE: "6c6840c754b5c4761f075ec47b8578668fd07f85833f5f655e8849c0b0fcb984",
  };
  const dir = "node_modules/" + sdk;
  for (const path of ["node_modules", "node_modules/@primitivesystemsdev", dir])
    assert.ok(lstatSync(path).isDirectory());
  assert.deepEqual(readdirSync(dir).sort(), Object.keys(expected).sort());
  for (const [name, digest] of Object.entries(expected)) {
    const path = join(dir, name);
    assert.ok(lstatSync(path).isFile());
    assert.equal(
      sha(readFileSync(path)),
      digest,
      "Unexpected SDK file " + name,
    );
  }
  console.log(
    "Verified registry SDK pins and parity with signed 0.2.0 runtime and types",
  );
}
