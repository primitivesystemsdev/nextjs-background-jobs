# Next.js background jobs with private CSV downloads

A customer starts a sales export and closes the tab. The server restarts. When they come back, the same request still produces one file, and another browser session cannot download it.

This App Router starter uses the [Primitive TypeScript SDK](https://github.com/primitivesystemsdev/typescript-sdk), a loopback worker and two SQLite databases. The worker accepts the request before it generates the file. No signup, cloud key or payment is required.

**Missing a CSV receipt?** Reopen your `/?request=…` link in the same checkout and browser session. If you lost the link, read [Recent exports](#did-the-request-or-the-worker-time-out). **Generate CSV** starts a new request.

**Already have a Next.js app?** [Compare `after()`, a PostgreSQL worker, a self-hosted sales route and a Server Action](#choose-a-worker-for-an-existing-app) before installing app dependencies.

**Before installing app dependencies**, [check a paginated export](#what-if-the-table-shows-only-one-page) or [try the worker offline](#try-the-worker-offline). Use your own checkout or get a fresh copy with `create-next-app`.

[Check one sales request against a known answer](sales/README.md#check-one-request-offline) with Node alone. Change the batch count and expected total before installing Next.js. For a single-file report, [keep a result to compare later](#does-your-report-return-json).

## Run locally

**Trying the standalone CSV app?** Keep it beside your project, outside npm workspaces. Use Node 24.24+ on the 24.x line and npm 11 on macOS or Linux. With npm 12 or a policy that excludes remote archives, use the [separate registry setup](registry/README.md).

[Use this template](https://github.com/new?template_owner=primitivesystemsdev&template_name=nextjs-background-jobs) or clone it. From a fresh checkout, review [setup.mjs](setup.mjs) and compare the publisher fingerprint and verifier digest in [verify-tools.mjs](verify-tools.mjs) with the [installation guide](https://primitivesystems.dev/docs/install) and an independent trusted source. Then run one command in the starter root.

```sh
node setup.mjs
```

Setup replaces this checkout's `node_modules` using `npm ci --ignore-scripts` and runs `npm run check`. It downloads dependencies and the pinned release verifier, verifies the installed SDK and CLI against the signed release, validates [the job](jobs/report.ts), builds Next.js and tests recovery on loopback. No hosted job is submitted. A failed step stops setup.

Look for `Verified SDK and CLI 0.2.0` and a local receipt with `"lostResponseRecovered":true`, `"workerWrites":1` and `"bytes":4107`. Setup starts the tested build and its local worker. Open [127.0.0.1:4470](http://127.0.0.1:4470), pick a **Report month**, then choose **Generate CSV** and **Verify and download**. Refresh to see your saved receipt. Stop with Ctrl+C.

| What you want | Command |
| --- | --- |
| Install, verify and exit without leaving servers running | `node setup.mjs --check` |
| Edit the verified checkout with hot reload | `npm run dev` |
| Repeat the recovery test offline after a verified build | `npm test` |

### Why did npm ci stop with EALLOWREMOTE?

The lockfile pins two signed archives from `primitivesystems.dev`. [npm 12](https://docs.npmjs.com/cli/v12/using-npm/config/#allow-remote) rejects these URL dependencies by default. Check `npm --version` locally and in CI. We verified the starter with npm 11.19.0. Keep your team’s installation policy in place. If it excludes remote archives, stop the root install and use the [separate registry example](registry/README.md).

For a server calling an **already deployed job**, the [registry SDK](https://github.com/primitivesystemsdev/typescript-sdk#install-in-an-application) installs separately. Changing only the package name in this checkout would break the starter’s imports and signed lockfile check.

After verification, run `./node_modules/.bin/primitivectl validate --help --json` to check the local command. Expect `"version":"0.2.0"` and `"operation":"validate"`. An unknown command can return general help with exit code zero. This starter uses `npm test` for the recovery exercise. The 0.2.0 CLI has no `test` command.

### Did the request or the worker time out?

**Generate CSV** shows how long the browser waited for the receipt, including reading the response. HTTP 202 means the app saved the run ID. HTTP 200 on replay means it already had the ID. Neither measures how long the worker ran. Watch **Export request** for the separate result.

Before sending, the page puts the request ID in the address bar. Save that link. It identifies the request even if the reply stalls, the app restarts or ten newer exports arrive. The link alone doesn’t confirm acceptance. The tab waits up to ten seconds for the receipt, including its response body, then gives the exact lookup its own ten seconds. **Check this request again** repeats only the read.

If you lost the link, reopen the demo in the same browser. **Latest exports** shows ten requests at a time. Choose **Older exports** to find an earlier one and **Open** to return to its link. Older versions without request links still have the list. An empty list in another session tells you nothing about the original request.

The local worker goes from queued to success or failure. For other [SDK statuses](app/export-status.ts), the page keeps checking during startup, retry waits and cancellation requests. **Worker timed out** is a final run status. **Check again** only reads the same run. If the request lost its reply before you saw a receipt, follow the recovery steps below.

[Status checks](app/observe-export.ts) pause when the tab is hidden. Come back to the tab for an immediate read. While you watch, the page checks twice a second for the first two seconds, then backs off to one read every ten seconds per running export. A read that takes ten seconds offers **Check again**. The worker can keep running.

## Break the connection after acceptance

For a new test, stop the demo and start it again with `DEMO_DROP_FIRST=1 npm run dev`. Choose **December 2026** and **Generate CSV**. The worker accepts the request and drops the reply. Restart with `npm run dev` and reopen the request link in the same browser. Choose **Recover request** on the `2026-12` row. Download the file and check the month in its 200 rows. Older copies without the picker support November only.

The picker sets the month for the next new export. Recovery uses the saved month even after a restart. Reusing an ID for a different month returns HTTP 409. Both synthetic files are 4,107 bytes, so the route checks the digest for that request’s month.

Use the original checkout, saved data and browser session. Reload tabs left open across an upgrade. **Recover request** checks that this session already owns the request before it contacts the worker. If it cannot find the request here, stop and return to the original copy. A fresh checkout can use the same local address without having your saved requests.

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

### Choose a worker for an existing app

If you already sent a request, skip setup. Return to the original app, account and database. Use the same request ID. Never start another report to find the first one.

For an optional log line that fits the route’s time limit, `after()` is enough. For a report, [simulate a restart](https://primitivesystemsdev.github.io/examples/after/) with **Stops after 202** and **Same account**. Both routes return 202, then the web process stops before the callback starts. Save the request before replying so a separate worker can pick it up.

From the starter root, [run `node first-export.mjs` offline](#offline-csv-check). Look for `Request 1 is queued. The worker has not started.`

| What the report needs | Where it runs | After a lost reply |
| --- | --- | --- |
| [Live orders from PostgreSQL](#watch-a-saved-order-report) | A separate worker reads the orders | Use `await orderReport(id, month).confirm()` with the original month. |
| An approved snapshot on one machine with persistent disk | The [sales route](sales/README.md#save-a-report-from-your-app) and a separate local worker | GET the original URL as the same user in the [same organization](sales/README.md#keep-may-separate-when-a-user-switches-organizations). |
| A fixed input for hosted execution | A Server Action submits a pure TypeScript calculation | If approval may have gone through, call only `check(id)`. |

For the sales route, use the [full starter](#try-the-worker-offline). For the PostgreSQL and Server Action checks, [download `next-offline-c1dea2ef.zip`](https://github.com/primitivesystemsdev/examples/releases/tag/next-offline-c1dea2ef). Compare its SHA-256 with the release before extracting it into a new empty folder outside your app. Keep the bundled `node_modules/` there. Review `next-offline/START.md` and the tests.

From `next-offline/` on macOS or Linux, use Bash or Zsh and Node 24.24+ on 24.x. Unset the optional test socket even if it looks empty.

```sh
unset NEXT_REPORT_TEST_SOCKET &&
node --test examples/next-postgres/client.test.mjs &&
node --test examples/next-hosted-report/report.test.mjs
```

Expect five PostgreSQL client tests and three Server Action tests. They simulate the database and hosted service. No install, server or account is needed. Follow the matching guide in `START.md` to connect your app.

### Watch a saved order report

Adding your first worker to a Next.js app with Postgres? If a monthly report outlasts the request, let a separate worker read the orders. The signed-in page can watch for a server-sent event and confirm the saved ID and month again before showing any amounts.

Try losing the reply offline. Download [`next-report-watch.zip`](https://github.com/primitivesystemsdev/examples/releases/tag/next-report-watch-ca1f8a02), compare its SHA-256 with the release and extract it into a new empty folder outside your app. From `next-report-watch/`, review `START.md` and the script, then run with Node 24.24+ on 24.x.

```sh
node examples/next-postgres/watch/try-report.mjs
node examples/next-postgres/watch/try-report.mjs --switch-account
```

Both runs should print `Sent 1 POST to /reports`. The original account sees five orders and two discrepancies. Switch accounts just before confirmation and the report is `missing`.

The demo uses sample orders and an in-memory row. It needs no install, browser or database. For a real worker, follow the database and route links in `START.md` in a separate checkout with a disposable database.

### Does your report return JSON?

The [CSV job](jobs/report.ts) imports the signed SDK and writes a file. Its route expects exactly 4,107 bytes. For a slow calculation over a fixed snapshot, try a standalone TypeScript function instead. Keep live database reads in your app or a networked worker.

To compare the result later, keep one run of the same 200 synthetic sales batches. With [gh first-worker v1.12.2](https://github.com/primitivesystemsdev/gh-first-worker/tree/b5b98da405d1f803f28e2ec41d76a1dad092b2e8#install) installed, this runs offline without app dependencies. Installation contacts GitHub. Use Node 24.24+ on 24.x and Bash or Zsh on macOS or Linux. Review the code first. The worker runs it with your permissions.

```sh
(
  set -eC
  trial=$(mktemp -d "$HOME/sales-report.XXXXXXXX")
  cd "$trial"
  pwd
  cat > report.mts <<'TS'
export function buildReport({ batches }: { batches: number }) {
  if (!Number.isInteger(batches) || batches < 1 || batches > 200) throw Error()
  let totalCents = 0
  for (let i = 1; i <= batches; i++) totalCents += (i * 47 + 13) % 997 + 1
  return { totalCents }
}
TS
  printf '%s\n' '{"batches":200}' > sample.json
  gh first-worker init './report.mts#buildReport'
  node first-job/worker.mjs check-module
  node first-job/worker.mjs request report-1 < sample.json
  node first-job/worker.mjs work-checked report-1 --timeout-ms 120000 < sample.json
  node first-job/worker.mjs result-checked report-1 < sample.json
)
```

Expect `{"totalCents":97059}`. For your own report, replace the function and synthetic input in a fresh directory. Keep the named export. If you miss a reply, return to the printed directory and run `node first-job/worker.mjs confirm report-1 < sample.json`. Don’t create another request.

From the printed directory, [stage and compare the finished request](https://github.com/primitivesystemsdev/gh-first-worker/blob/b5b98da405d1f803f28e2ec41d76a1dad092b2e8/README.md#check-a-45-second-report) locally. Stop unless you see `"matchesSavedResult":true`. Keep that shell, stage and input.

For one hosted comparison, start at step 2 of [Next.js Server Actions](https://github.com/primitivesystemsdev/examples/blob/main/examples/next-hosted-report/README.md#prepare-your-report-once). Use the existing stage for the build and keep the printed directory as `$app` for the input. Put the actions in your own authenticated Next.js app with PostgreSQL. Leave this starter’s SDK and lockfile alone. Get approval to upload and activate the job, then separate approval to spend credit on one development run. After submission, use only `check`, even if the reply was lost. Do not submit from the terminal as well.

### Your first change in an existing Next.js app

Running on one machine with persistent disk? [Return 202 from a Next.js invoice route](invoice/next/README.md) and check that two users can reuse one ID across restarts. [Show when a job finishes](invoice/next/EVENTS.md) with server-sent events. [Stop watching at sign-out](invoice/next/better-auth/README.md) with Better Auth. Try it before installing Next.js. If your app owns the amounts, [load an authorized snapshot](invoice/README.md) instead.

Keep the demo separate. Start with the [POST handler](app/api/exports/route.ts) in an authenticated Node App Router route. Put the request record in your app's database before connecting a worker. Give each request a unique owner and request ID pair. Record the approved input snapshot, target and job version once, with space to save the returned run ID.

For the local CSV demo, test the handoff with a synthetic report. Interrupt the reply after acceptance, then resubmit the stored input with the original key. Check that the same owner gets the original run and a different user cannot see or download it. See the [Postgres example with signed sessions](https://github.com/primitivesystemsdev/examples/tree/main/saas-starter) for durable storage and access checks.

Keep the local worker and demo cookie on loopback. Before switching to a deployed job, enforce quotas, recheck current access on every read and require artifact expiry. Use a server-only SDK client with a key restricted to `read,run`. Only send approved, non-sensitive inputs [within the limits](https://primitivesystems.dev/limits).

### What if the table shows only one page?

Run [the snapshot test](snapshot.test.mjs) with Node 24.24+ on the 24.x line. It uses synthetic rows and needs no install.

```sh
node --test snapshot.test.mjs
```

Both files contain 200 rows and 4,107 bytes. One repeats batches 151–175 and drops 176–200. Only the complete file matches the expected digest computed from the ordered source **before pagination**. For your own export, keep `downloadVerified` and [check the CSV against the saved snapshot](https://github.com/primitivesystemsdev/examples/blob/59a3d6674945484f258692d3c283a6780569455d/docs/csv-completeness.md). The [demo route](app/api/exports/route.ts) returns HTTP 502 for a different CSV until you adapt its fixed size and digest checks.

Pick a cutoff using your app’s request budget and measured export times. Use the **filtered total** for that snapshot. If you queue above 10,000, fetch the remaining pages at 10,000 and queue one export at 10,001. Refresh an unknown total before deciding.

The demo generates rows from an account and month. If a different job needs `{ rows }`, measure that JSON. Both larger examples exceed the [256 KiB input limit](https://primitivesystems.dev/limits) even though their CSVs are smaller than 256 KiB. Keep private or oversized rows in your app. Use an app worker if you need database access. Hosted jobs cannot fetch pages.

### Where to change the report

- [The route](app/api/exports/route.ts) records the owner, request ID and approved month before submitting. Keep the same input and idempotency key on recovery. Persist the input snapshot, target project and job version when replacing the fixed sample.
- [The worker](worker.mjs) schedules queued rows again on startup. The 1.5-second delay makes the pending state visible. A restart can repeat a calculation. A conditional update protects the result. For external effects, enforce uniqueness at their destination.
- [The page](app/page.tsx) checks status separately from download. The route matches the file ID returned by the job, checks the expected name, type, 4,107 bytes and SHA-256, then verifies the downloaded bytes. Run `node --test reader.test.mjs` to exercise the handler without starting either server. When adapting the [job](jobs/report.ts), update the [manifest](jobs/report.json), preview, route and [test expectations](verify.mjs) together. Use an independent expected result for your input.
- Restart both processes after updating. The old worker omits the returned ID, so the updated route refuses its downloads. The updated worker reuses the single file ID stored for each successful demo row. The app and worker each add a month column to their local SQLite table. Older rows keep November 2026. Keep both processes updated when using December. Only the exact expected file can pass. The local fixture has no expiry. The route checks a supplied expiry before and after download. Require an expiry when switching to hosted files.

Keep ports 4470 and 4471 on loopback. The anonymous cookie lasts one day. Local data stays in `.receipts/` until you remove it. This demo measures local recovery only. Do not expose it to the internet.

## Try the worker offline

Recovering a submitted CSV? Reopen the original checkout in the same browser session. A new copy has no record of the request.

Use Node 24.24+ on the 24.x line. If you already have the starter, skip to the [offline CSV check](#offline-csv-check).

Use [create-next-app](https://nextjs.org/docs/app/api-reference/cli/create-next-app) outside npm workspaces in a directory where `receipt-app` doesn't exist. This fetches the generator and a pinned copy of the starter without installing app dependencies or creating a Git repository.

Once the app is running, save the `/?request=…` link when you choose **Generate CSV**. [Reopen it](#did-the-request-or-the-worker-time-out) even if ten newer exports have arrived.

```sh
test ! -e ./receipt-app && test ! -L ./receipt-app &&
npx --yes --ignore-scripts create-next-app@16.5.3 receipt-app \
  --example https://github.com/primitivesystemsdev/nextjs-background-jobs/tree/674159f5e684f1f6e3ff0c368f1cbd6646ac0f83 \
  --use-npm --skip-install --disable-git --yes &&
cd ./receipt-app
```

Save `npm run dev` for after [signed setup](#run-locally). In `receipt-app`, [verify a CSV offline](#offline-csv-check) with Node alone. For a JSON result, use First Worker to [test a sales route after a lost reply](sales/README.md#save-a-report-from-your-app). Neither check needs Next.js or the invoice setup.

The registry setup omits the sales route. For the [organization switch](sales/README.md#keep-may-separate-when-a-user-switches-organizations), check that `sales/handlers.mts` exports `organizationSalesLookup`. Older copies can pass the single-owner test without it. Use a fresh starter for the test and keep saved requests with their original worker.

**Let the caller exit.** The invoice example uses a synthetic owner and runs in separate Node processes without starting a server. If `invoice/check.mjs` is missing, keep any existing queue with its original worker and start in a fresh copy. Older copies can return a previous total when amounts change under the same ID.

In `receipt-app`, follow [the invoice setup](invoice/README.md#try-the-handoff) through `node --test invoice/check.mjs`. Then try losing the reply.

1. Run `node invoice/try.mjs request` and close the terminal without using the reply.
2. Reopen the same directory. Run `node invoice/try.mjs read` to check the saved amounts without submitting or running work.
3. If you see `202 pending` and approve the calculation, run `node invoice/try.mjs work`. Run `node invoice/try.mjs read` again. Expect three amounts totaling 250 cents. If a check fails, inspect the original input and queue before retrying.

For a signed-in app, [load the authorized amounts on the server](invoice/README.md#connect-your-app). For a client sending synthetic amounts, [try the App Router example](invoice/next/README.md).

### Offline CSV check

Review [first-export.mjs](first-export.mjs) and run it from the starter root (`receipt-app` above). No further downloads are needed.

```sh
node first-export.mjs
```

The app saves a pending request and closes SQLite before starting a worker. Two successive threads compute the same synthetic export. Only the first can fill the empty CSV column. The reader verifies 4,107 bytes against the expected digest and checks that another owner sees no row. The temporary database is deleted on exit.

The thread shares the app's lifetime. A production deployment needs a way to pick up saved work after a process exits. For actual HTTP recovery, review [the setup steps](#run-locally) before using `node setup.mjs --check`. That check downloads dependencies and a release verifier.

## Coding agents

Already have a pure TypeScript function and no queue? Use the [TypeScript guide](https://github.com/primitivesystemsdev/examples/blob/3e40e585a299be2a6765c1b163f53e5ea1a826da/skills/first-typescript-worker/SKILL.md) to time it on synthetic input and decide whether it needs a worker. Saving a job requires a private, persistent disk shared with the app.

For a private CSV download, [First Next.js export](skills/first-nextjs-export/SKILL.md) maps a slow route to a saved request and a worker. Installing this guide adds Markdown only.

The starter includes only the workload checklist in `.agents/skills/`. To add the Next.js guide, review it first. Run these commands offline from the starter root with GitHub CLI 2.94.0. An unzipped copy works too.

```sh
test ! -e .agents/skills/first-nextjs-export &&
test ! -L .agents/skills/first-nextjs-export &&
gh skill install --from-local . first-nextjs-export --scope project --agent codex &&
gh skill list --scope project --agent codex
```

Look for `first-nextjs-export` alongside `primitive-background-jobs`. The checks stop if the destination is taken. Keep the installed copy out of Git because it includes a local path. To undo this step, remove only the copy you added in `.agents/skills/first-nextjs-export/`.

For an optional network preview, use a clean checkout at a published commit of the original repository.

```sh
rev=$(git rev-parse HEAD) &&
gh skill preview primitivesystemsdev/nextjs-background-jobs "skills/first-nextjs-export@$rev"
```

To copy the reviewed skill into **another trusted project** instead, run this offline from that project's root. Adjust the sibling path and check that `.agents/skills/first-nextjs-export` is free first.

```sh
gh skill install --from-local ../nextjs-background-jobs first-nextjs-export --scope project --agent codex
```

Codex and GitHub Copilot share that directory. Keep machine-specific paths out of commits.

Read [AGENTS.md](AGENTS.md) and the [included workload skill](.agents/skills/primitive-background-jobs/SKILL.md). The skill helps decide when to keep an existing queue. To opt into the read-only docs server, review [.mcp.json.example](.mcp.json.example) and [your client's setup and privacy instructions](https://github.com/primitivesystemsdev/examples/blob/main/docs/mcp-clients.md). Merge the entry into your project configuration only if needed. Never include customer data or secrets in queries.

[MIT license](LICENSE) · [More examples](https://github.com/primitivesystemsdev/examples) · [Hosted retry demo](https://primitivesystems.dev/try)
