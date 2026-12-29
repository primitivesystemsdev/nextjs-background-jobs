---
name: first-nextjs-export
license: MIT
description: Choose a first Next.js background worker for an existing app and rehearse it offline. Use for an App Router request that times out, a lost submission reply, or a private CSV export that must finish after the tab closes.
---

# Move one private export out of a request

**Lost a reply?** Skip setup. Return to the original app, account and database. Look up the same request ID. Never start another report to find the first.

Trace the request from the first click to the first downloaded byte. Does the result need to survive a disconnect or a deploy? Keep the current runtime when it can do the work. The local exercises need no account. Running a hosted job with Primitive costs credit.

## Choose one path

Pick the first row that fits.

| Need | Path | After a lost reply |
| --- | --- | --- |
| The existing stack can finish the work | Keep it. Fix the query, stream the response or use its queue. Next.js [after](https://nextjs.org/docs/app/api-reference/functions/after) suits small tasks within the route's duration limit. | Use the app's own status lookup. |
| Live PostgreSQL orders | A separate worker reads the orders. | Call `await orderReport(id, month).confirm()` with the original ID and month. |
| Approved snapshot on one self-hosted machine with persistent disk | Use the [sales route in the full starter](https://github.com/primitivesystemsdev/nextjs-background-jobs/blob/4ab0626ad8b45073d79cb490650010f1236108f4/sales/README.md#save-a-report-from-your-app). | GET the original URL as the same user in the same organization. Discard stale responses after a switch. |
| Deterministic calculation over a fixed snapshot | A Server Action submits a pure TypeScript function. | If approval may have gone through, call only `check(id)`. |
| Private CSV starter | Run it separately, outside the app and npm workspaces. | Reopen the original checkout and browser session. Read **Recent exports**. Do not choose **Generate CSV**. |

These names belong to the examples. In another app, find its own routes, functions and saved IDs. A worker thread can help with CPU contention but ends with the process. For later retrieval, save work in durable storage and make sure another process can pick up unfinished rows.

## Rehearse offline

For PostgreSQL or a Server Action, use the README's [offline preview](https://github.com/primitivesystemsdev/nextjs-background-jobs#choose-a-worker-for-an-existing-app). Download [`next-offline-c1dea2ef.zip`](https://github.com/primitivesystemsdev/examples/releases/tag/next-offline-c1dea2ef) and compare its SHA-256 with the release. Extract it into a new empty folder outside the app, keeping `node_modules/` there. Review `next-offline/START.md` and the tests. From `next-offline/`, run this in Bash or Zsh on macOS or Linux with Node 24.24+ on 24.x.

```sh
unset NEXT_REPORT_TEST_SOCKET &&
node --test examples/next-postgres/client.test.mjs &&
node --test examples/next-hosted-report/report.test.mjs
```

Expect five PostgreSQL client tests and three Server Action tests. They simulate the database and hosted service. After the download, no network, install, server or account is needed.

For the CSV starter on Node 24.24+ on 24.x, review `first-export.mjs`, then run `node first-export.mjs` from its root. The [starter walkthrough](https://github.com/primitivesystemsdev/nextjs-background-jobs#try-the-worker-offline) separates this from the full App Router test.

The CSV exercise should report two deliveries, one saved CSV, 4,107 verified bytes and a second owner denied. Report what you observed. Follow the developer’s permissions for downloads and changes. Get explicit approval before using credentials, deploying or spending credit.

## Connect the app after the rehearsal

- For live rows, [connect the App Router route](https://github.com/primitivesystemsdev/examples/blob/990f2b3036ea5768828966604df28818ee38587a/examples/next-postgres/README.md#add-one-app-router-route). The app and worker must reach the same PostgreSQL primary.
- For the sales route, check current access on every lookup. Require CSRF protection and approval of the exact snapshot on save. For organization switching, verify that `sales/handlers.mts` exports `organizationSalesLookup`.
- For hosted execution of small, fixed inputs without secrets or network calls, [prepare a Server Action review](https://github.com/primitivesystemsdev/examples/blob/990f2b3036ea5768828966604df28818ee38587a/examples/next-hosted-report/README.md#prepare-your-report-once). Skip setup if a request may already exist. Never infer approval from a rehearsal.

## Map the change to the application

In the Next.js starter, the POST handler in `app/api/exports/route.ts` records intent, `worker.mjs` schedules a queued row, `jobs/report.ts` builds the CSV and `app/page.tsx` checks status separately from download. For another app, identify the corresponding files before proposing edits. The starter uses a synthetic cookie and sample sales. In copies with a month picker, check that a December request still yields December after a restart leaves November selected. Recover the saved row, even if the picker has changed. Keep the app's real authentication in place.

1. Create one stable ID per user action before the first POST. In the authenticated handler, bind that ID to the owner. Store immutable input or snapshot reference, target and job version before dispatch. Enforce uniqueness. A retry with changed input must conflict. Return 202 with an application status URL after durable acceptance.
2. Extract the computation into a function of bounded input. Keep credentials out of job data. In the worker, publish the result only if the request is still pending. Use a destination-side unique key for external writes. A crash can repeat the computation.
3. On an ambiguous reply, check for a saved run first. Reuse the same key and input only if the runner still deduplicates them and a first launch now would be acceptable. Otherwise leave the request unresolved. A later rejection cannot settle an earlier unknown attempt.
4. Authenticate every status and download request. Scope the lookup to the current owner. Serve a file only after success and verification of the returned file ID, expected type, length, digest and retention. A missing file needs an explicit recovery decision.

## Prove the handoff

Only rehearse retries on synthetic data with a known deduplication window. With the worker stopped, confirm that the request stays pending until pickup. In a separate test, drop the acknowledgement after acceptance, restart the app and check for the same request within that window. Check one stored result, deny a second session and reject corrupted bytes. Count committed writes independently of matching file hashes.
