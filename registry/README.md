# Recover a private CSV export with the npm SDK

This local Next.js app uses `@primitivesystemsdev/sdk@0.2.0` from npm. Use Node 24.20+ on the 24.x line with npm 11 or 12 on macOS or Linux. No service account or API key is needed. The [original starter](https://github.com/primitivesystemsdev/nextjs-background-jobs#run-locally) also validates the job with the signed CLI. This copy omits the CLI.

## Create the app

Already see `verify-sdk.mjs` next to your app's `package.json`? Skip to [Install and run](#install-and-run).

Start in a clean [starter checkout](https://github.com/primitivesystemsdev/nextjs-background-jobs). Review [the generator](https://github.com/primitivesystemsdev/nextjs-background-jobs/blob/main/registry/create.mjs). It copies a fixed list of starter files, updates SDK imports and the Next.js configuration and keeps the remaining registry packages pinned.

Choose a **new directory outside the starter and outside npm workspaces**. Its parent must exist. Change the path in both commands if needed. An existing destination stops generation.

```sh
node registry/create.mjs ../private-export-registry &&
cd ../private-export-registry
```

## Install and run

From the new app directory, check the publisher fingerprint in [verify-sdk.mjs](verify-sdk.mjs) against the [installation guide](https://primitivesystems.dev/docs/install) and an independent trusted source. Check that `npm prefix` prints the app's own directory. If it selects a workspace root, choose a standalone destination before installing.

```sh
test -f ./verify-sdk.mjs &&
test "$(npm prefix)" = "$(pwd -P)" &&
npm ci --ignore-scripts &&
npm run check &&
npm run dev
```

The check fetches public signature metadata from `primitivesystems.dev` over HTTPS. It checks the installed runtime and types against the signed SDK 0.2.0 manifest before building Next.js. The npm archive has its own integrity value. The verifier pins the registry-specific metadata, README and license separately. Stop if verification fails. Keep your existing npm policies in place.

The recovery test restarts the web app and a local worker after a lost reply. It checks for a single 4,107-byte file, a pending download (409), another session (404) and damaged bytes (502). After a verified build, `npm test` repeats the test on loopback with temporary storage.

Open [127.0.0.1:4470](http://127.0.0.1:4470), choose **Generate CSV**, then **Verify and download**. Stop with Ctrl+C. To lose the first reply, start with `DEMO_DROP_FIRST=1 npm run dev`, generate a new export and stop. Restart with `npm run dev` and select **Recover request** in the same browser.

If the local worker rejects the only attempt before queueing it, the page shows **Request rejected**. Check the demo input. If a reply was lost or attempts overlapped, keep the original ID. [How the route handles retries](https://github.com/primitivesystemsdev/nextjs-background-jobs#when-should-i-stop-retrying).

Keep ports 4470 and 4471 on loopback. The anonymous cookie lasts one day. Local exports stay in `.receipts/`. Use synthetic data. [Production considerations](https://github.com/primitivesystemsdev/nextjs-background-jobs#adapt-it-to-your-app) include authentication, shared storage, expiry and quotas.
