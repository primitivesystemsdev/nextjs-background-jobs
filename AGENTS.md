# Working on private exports

Check for an existing request before setup. For this CSV starter, use the original checkout and browser session. Reopen the saved `/?request=…` link or read **Recent exports** first. Never generate a new CSV to recover a reply.

For an existing Next.js app, [choose the report path](README.md#choose-a-worker-for-an-existing-app) before installing anything. For live PostgreSQL orders, confirm the original ID and month. If a Server Action approval might have gone through, use only `check(id)`. For a new trial, keep the offline ZIP outside the app and unset `NEXT_REPORT_TEST_SOCKET` before either test.

For the [self-hosted sales route](sales/README.md#save-a-report-from-your-app), GET the original URL as the same user in the same organization. Never repeat POST to check. For an approved trial in a fresh starter, stop after `--init`, review the source and generated files, then run `node --test sales/handlers.test.mjs`. Look for the organization-switch subtest.

Use Node 24.24+ on the 24.x line. For npm 12 or a project that excludes URL packages, follow the [separate registry setup](registry/README.md) outside any workspace. It omits CLI validation. Keep the signed root lockfile intact.

For a new invoice API on persistent local disk, [try the generated route](invoice/next/README.md). Keep the app and worker on one machine and use the owner from the server session for every POST and GET. Keep the generated folder out of Git. This example uses synthetic amounts.

For [server-sent events](invoice/next/EVENTS.md), run `node --test events.test.mjs watch.test.mjs` from `invoice/next/` after generation. Keep amounts out of the stream.

For [Better Auth](invoice/next/better-auth/README.md), run the session check from its own directory with synthetic users. Keep the test database and helpers out of the app.

For server-approved amounts, [check the authorized snapshot](invoice/README.md) in a separate project queue. Run `node --test invoice/check.mjs` after setup. If GET or POST returns 409, check the original snapshot before taking further action.

For the root app use npm 11. Review the [setup and release pins](README.md#run-locally). From a standalone checkout, run `node setup.mjs --check` to install and verify without leaving the app running. Omit `--check` to serve the verified build on loopback. Run `npm test` for an offline check after a verified build.

- For a first private export, [map the route to a worker](skills/first-nextjs-export/SKILL.md). The [offline exercise](README.md#try-the-worker-offline) uses a temporary database and two threads.
- For a self-contained TypeScript calculation, [check the sales total](README.md#does-your-report-return-json) outside this project. Keep paid runs separate. After a Server Action submission, only check the original request.
- For a JSON calculation on one machine, [try the invoice worker](invoice/README.md). Supply the app’s session checks and immutable snapshots. Use persistent local disk for SQLite. On Vercel Functions, choose shared storage and a separate worker.
- Keep credentials and source reads outside the job. The [workload checklist](.agents/skills/primitive-background-jobs/SKILL.md) covers when to use an existing networked worker.
- Preserve the owner check in `app/api/exports/route.ts`, including on retry and download. Never replace a request key after an ambiguous response.
- Check for a queued receipt before completion. The test restarts both processes twice, recovers a single 4,107-byte file and checks HTTP 409 while queued, 404 for another session and 502 for damaged bytes.
- Bind only to loopback. Leave `.receipts/`, credentials and downloaded files out of commits. Use synthetic data. Local results do not establish hosted delivery, latency or cost.
- The optional docs connector is off by default. No remote tool, cloud account or deployment is needed for the recovery test.
