# Next.js background jobs with private CSV downloads

A customer starts a sales export and closes the tab. The server restarts. When they come back, the same request still produces one file, and another browser session cannot download it.

This App Router starter uses the [Primitive TypeScript SDK](https://github.com/primitivesystemsdev/typescript-sdk), a loopback worker and two SQLite databases. The worker accepts the request before it generates the file. No signup, cloud key or payment is required.

## Run locally

**Using npm 12?** [Run the same export and recovery exercise with packages from npm](registry/README.md). The separate app uses the registry SDK. Choose the npm 11 setup below for signed SDK and CLI archives with job validation.

Use **Node 24.20+ on the 24.x line** and npm 11 on macOS or Linux. [Create a repository from this template](https://github.com/new?template_owner=primitivesystemsdev&template_name=nextjs-background-jobs) or clone it directly.

Before running the commands, check the publisher fingerprint and verifier digest in [verify-tools.mjs](verify-tools.mjs) against the [installation guide](https://primitivesystems.dev/docs/install) and an independent trusted source. If you already cloned your own copy, open its directory and start at `npm ci`.

```sh
git clone https://github.com/primitivesystemsdev/nextjs-background-jobs.git &&
cd nextjs-background-jobs &&
npm ci --ignore-scripts &&
npm run check &&
npm run dev
```

Open [127.0.0.1:4470](http://127.0.0.1:4470). Choose **Generate CSV** and then **Verify and download**. Check the first three rows against the preview. Refresh the page to see the saved receipt. Stop with Ctrl+C.

`npm run check` fetches the [release verifier](verify-tools.mjs), checks its pinned digest, verifies the installed SDK and CLI against the signed release, validates [the job](jobs/report.ts), builds Next.js and runs the recovery test. If any step fails, stop before starting the app. Once verified and built, `npm test` uses loopback only and temporary storage.

### Why did npm ci stop with EALLOWREMOTE?

The lockfile pins two signed archives from `primitivesystems.dev`. [npm 12](https://docs.npmjs.com/cli/v12/using-npm/config/#allow-remote) rejects these URL dependencies by default. Check `npm --version` locally and in CI. We verified the starter with npm 11.19.0. Keep your team’s installation policy in place. If it excludes remote archives, stop the root install and use the [separate registry example](registry/README.md).

For a server calling an **already deployed job**, the [registry SDK](https://github.com/primitivesystemsdev/typescript-sdk#install-in-an-application) installs separately. Changing only the package name in this checkout would break the starter’s imports and signed lockfile check.

After verification, run `./node_modules/.bin/primitivectl validate --help --json` to check the local command. Expect `"version":"0.2.0"` and `"operation":"validate"`. An unknown command can return general help with exit code zero. This starter uses `npm test` for the recovery exercise. The 0.2.0 CLI has no `test` command.

## Break the connection after acceptance

Stop the demo and start it again with `DEMO_DROP_FIRST=1 npm run dev`. Generate a fresh export. The worker commits the request and drops the connection. Restart with `npm run dev` and reload in the same browser. Choose **Recover request** to retrieve the original run. Generating another export would create a new request.

| What the automated test does | Expected result |
| --- | --- |
| Pause processing, lose the response and restart both processes | One queued row. The requesting browser can recover its run ID. |
| Download too soon or use a different session | HTTP 409 while queued. HTTP 404 for a different session. |
| Restart both processes again with processing enabled | One conditional write and a 4,107-byte CSV with the expected SHA-256. |
| Replace the file with incorrect bytes of the same length | HTTP 502. No file is returned. |

### When should I stop retrying?

The local worker returns 422 before queueing an invalid request. If that was the only attempt, the page shows **Request rejected**. Correct the demo input before creating a new export. Repeating the rejected request leaves the worker alone.

A rejection on a later attempt cannot tell you what happened to the original. Keep its ID and use **Recover request** after resolving the problem. The same rule applies to overlapping attempts and saved requests from older versions. A saved run takes priority over a late error. See [the route tests](reader.test.mjs). Check your own service’s acceptance and retry rules before using this approach.

## Adapt it to your app

- [The route](app/api/exports/route.ts) records the owner and request ID before submitting. Keep the same input and idempotency key on recovery. Persist the input snapshot, target project and job version when replacing the fixed sample.
- [The worker](worker.mjs) schedules queued rows again on startup. The 1.5-second delay makes the pending state visible. A restart can repeat a calculation. A conditional update protects the result. For external effects, enforce uniqueness at their destination.
- [The page](app/page.tsx) checks status separately from download. The route matches the file ID returned by the job, checks the expected name, type, 4,107 bytes and SHA-256, then verifies the downloaded bytes. Run `node --test reader.test.mjs` to exercise the handler without starting either server. When adapting the [job](jobs/report.ts), update the [manifest](jobs/report.json), preview, route and [test expectations](verify.mjs) together. Use an independent expected result for your input.
- Restart both processes after updating. The old worker omits the returned ID, so the updated route refuses its downloads. The updated worker reuses the single file ID stored for each successful demo row. Existing rows need no migration. Only the exact expected file can pass. The local fixture has no expiry. The route checks a supplied expiry before and after download. Require an expiry when switching to hosted files.
- For real users, replace the local cookie and SQLite with authenticated sessions, shared durable storage, expiry and quotas. [See a Postgres implementation with signed sessions](https://github.com/primitivesystemsdev/examples/tree/main/saas-starter). Keep database reads and credentials on the server. [Check workload limits](https://primitivesystems.dev/limits) before choosing a hosted worker.

Keep ports 4470 and 4471 on loopback. The anonymous cookie lasts one day. Local data stays in `.receipts/` until you remove it. This demo measures local recovery only. Do not expose it to the internet.

## Coding agents

Read [AGENTS.md](AGENTS.md) and the [included workload skill](.agents/skills/primitive-background-jobs/SKILL.md). The skill helps decide when to keep an existing queue. To opt into the read-only docs server, review [.mcp.json.example](.mcp.json.example) and [your client's setup and privacy instructions](https://github.com/primitivesystemsdev/examples/blob/main/docs/mcp-clients.md). Merge the entry into your project configuration only if needed. Never include customer data or secrets in queries.

[MIT license](LICENSE) · [More examples](https://github.com/primitivesystemsdev/examples) · [Hosted retry demo](https://primitivesystems.dev/try)
