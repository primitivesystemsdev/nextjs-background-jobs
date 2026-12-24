# Call a generated invoice worker from an App Router route

Use this for a self-hosted Node app with a private, persistent disk shared with one worker process. The example totals three synthetic amounts. For a sum this small, calculate it in the request. Queue a slower calculation when the result needs to survive a restart.

Use this route when your server owns the amounts. For a new queue with synthetic amounts from the caller, [use the built-in 202 route](next/README.md).

Keep existing requests on their original route, client, worker and queue. The [0.6.0 walkthrough](https://github.com/primitivesystemsdev/nextjs-background-jobs/tree/c3c104214c82f97165c008e2fe5c8ee23f46aa96/invoice) uses an older client that cannot check input on GET. Don’t replace files in that project. Use a fresh directory for this example.

## Try the handoff

From the starter root, use Node 24.24+ on 24.x and npm 11. The first command downloads the package from npm. Start with no `invoice-worker/` directory.

```sh
npx --workspaces=false --ignore-scripts --yes @primitivesystemsdev/first-worker@0.12.0 --init --example
```

Review `invoice-worker/report.mts`, `invoice-worker/first-job/job.json`, [the handlers](handlers.mts), [the check](check.mjs) and [the runner](try.mjs). Try losing the POST reply and reusing the same ID with different amounts. This test uses a temporary copy, local Web Requests and no HTTP server or Next.js install.

```sh
node --test invoice/check.mjs
```

Expect one pass. To keep a request on disk yourself, run each line separately. Close the terminal after the first line and reopen it in the same project.

```sh
node invoice/try.mjs request
node invoice/try.mjs read
node invoice/try.mjs work
node invoice/try.mjs read
node invoice/try.mjs request
```

Expect 202 pending twice, 200 with `{"count":3,"total":250}` twice, then 200 succeeded. Only `work` runs the calculation. It selects this example's ID. Leave the private `invoice-worker/first-job/requests.sqlite` database in place for replay.

## Connect your app

In a separate trusted Next.js app, run the same generator from the package root with no existing `invoice-worker/`. Keep the queue out of Git. Review the generated files. Copy [handlers.mts](handlers.mts) to `invoice-worker/handlers.ts` without overwriting existing code. In a new `app/api/invoices/route.ts` use your application's existing authorization and snapshot lookup.

```ts
import { invoiceHandlers } from "../../../invoice-worker/handlers";
import { loadAuthorizedInvoice } from "../../../data/invoices";

export const runtime = "nodejs";
const invoices = invoiceHandlers(loadAuthorizedInvoice);
export const POST = invoices.POST;
export const GET = invoices.GET;
```

Adjust the relative imports for `src/app`. Supply an async `loadAuthorizedInvoice(request, id)` function in `data/invoices.ts`. Check the current session and access to that snapshot on each call, including before returning the result. Return `null` for denied or missing records, otherwise return `{ owner, cents }`. Use a stable, server-derived owner ID string and an immutable, nonempty array of whole cents from 0 to 2,147,483,647 each. Keep the JSON within 256 KiB and the data synthetic. Use a new snapshot ID for any change. Keep your app's write protections and quotas.

- Send an empty `POST /api/invoices?id=sample-1` for an approved snapshot. Use 1–64 lowercase letters, digits or hyphens, starting with a letter or digit. A 202 means saved.
- After a lost reply or `save_unknown`, GET the same URL as the same user. It checks the authorized amounts in order and the job definition against the saved request. It never submits work. A 409 on either method means a mismatch. Stop and check the original snapshot. Never use a new ID to retry.
- Review the oldest pending job. With approval to run it, use `node invoice-worker/first-job/worker.mjs work-next` from the app root. For continuous pickup see the generated `first-job/README.md` inside `invoice-worker/`.
- GET the returned `Location` with the same session. Expect 202 while pending and 200 with the verified count and total when ready. A 404 means the snapshot is unavailable to this caller. A 503 leaves the save or result unconfirmed. For `checked_client_required`, use the original handler for that older worker. Otherwise check the original queue and snapshot. Repeat the same POST only there with continued approval. It can save work if the first never arrived.

Start Next in the app root. The adapter loads the generated client directly from disk so it can find the worker beside it. Keep that directory outside the server bundle on the same machine and preserve its data across deploys. Stop accepting new requests and finish pending work before changing code.

[Vercel Functions](https://vercel.com/docs/functions/runtimes) have instance-local scratch space. They cannot share this SQLite queue across restarts. [Next.js `after`](https://nextjs.org/docs/app/api-reference/functions/after) also has a duration limit. For serverless hosting, use durable shared storage and a separate worker or queue.
