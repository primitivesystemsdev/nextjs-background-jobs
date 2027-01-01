# Try the sales total before choosing a queue

The [Next.js page](../app/page.tsx) shows three batches. What does the full
month add up to? [buildReport](report.ts) uses the page’s own
[subtotal calculation](subtotal.mjs) for all 200 batches. The input is
[synthetic](sample.json). This is a small calculation you could keep inline.

Use Bash or Zsh in the starter root on a private development machine with
Node 24.24+ on 24.x. The npx commands below use npm 11. Skip this if you’re
looking for a lost CSV. Check Recent exports in the original browser session.

## Check one request offline

In a fresh copy with [case.json](case.json), review [the test](case.test.mjs),
[the request builder](handlers.mts) and the report above. Run this from the
starter root without installing anything.

```sh
node --test sales/case.test.mjs
```

Expect one pass. The first 20 batches total 10,150 cents. Batch 21 adds
just 4 cents, bringing the total to 10,154.

Edit `sales/case.json` with a synthetic batch count (1–200) and a total you
calculated independently. Try 3 and 324. Change only the answer to 325 and
rerun to see the failure, then restore 324. Keep `sample.json` unchanged.

The test checks which fields the route would send and runs the report in
a Node thread with your permissions. It creates no queue or saved receipt.

## Check the entry without running it

Allow npm to download First Worker if needed. No Next.js install, account
or project key is required.

```sh
npx --workspaces=false --ignore-scripts @primitivesystemsdev/first-worker@0.60.0 --try-function './sales/report.ts#buildReport' < sales/sample.json
```

Look for `"mode":"review"` and `"inputBytes":16`. Editing `subtotal.mjs`
leaves the digest of `report.ts` unchanged. This check does not verify the
export or load your modules. Review both files and the sample each time.

## Run one temporary request

Only proceed if you approve running the function and its imports with your
permissions, including file and network access. Use pure code and synthetic
data. First Worker prints the result and normally removes the temporary
queue. Keep any leftover `.first-worker-try-*` folder out of builds and Git.

```sh
npx --workspaces=false --ignore-scripts @primitivesystemsdev/first-worker@0.60.0 --try-function './sales/report.ts#buildReport' --run-trusted < sales/sample.json
```

Expect `"before":"pending"`, `"after":"succeeded"` and `"result":{"totalCents":97059}`.
The first three batches total 324 cents. A shortcut like `batch * 47 + 14`
matches those rows but gives 1,001 cents at batch 21, where the CSV has 4.
To check every batch, review and run `node --test snapshot.test.mjs`.

For your own function, use the same export syntax and relative imports
with extensions that plain Node can load. For a 90-second calculation,
add `--timeout-ms 120000` after `--run-trusted`. The default is 30 seconds.

The trial keeps no recoverable request. An app worker can keep the local
helper. The [standalone example](../README.md#does-your-report-return-json)
needs one file for its comparison. The [CSV job](../jobs/report.ts) uses
the SDK and its own worker context.

## Show the saved total in Next.js

**Already saved this request?** Run only `node sales/read-total.mjs`
from the original starter root. Keep the same files, input and queue.

Want your app to save the request? [Use an approved sales snapshot](#save-a-report-from-your-app).

For a new request, keep the app and worker on one private machine with
persistent storage. From the starter root, create a new `first-job-sales/`
directory. Keep it out of Git.

```sh
npx --workspaces=false --ignore-scripts @primitivesystemsdev/first-worker@0.60.0 --init --from './sales/report.ts#buildReport' --name sales
```

Review `first-job-sales/job.json`, the code, imports and synthetic input.
To save one approved request, run once.

```sh
node first-job-sales/worker.mjs request sales-1 < sales/sample.json
```

Open a new terminal. Even if you missed the reply, check from the same
starter root with `node sales/read-total.mjs`. The [reader](read-total.mjs)
checks the original ID, input bytes and job definition without submitting.
Stop on a mismatch or unknown outcome. Only if pending, still approved
and no other worker is active, run the reviewed code with your permissions.

```sh
node first-job-sales/worker.mjs work-checked sales-1 --timeout-ms 120000 < sales/sample.json
```

Run `node sales/read-total.mjs` again. Expect `Total: 97059 cents`.

For a local page, add `app/sales-total/page.tsx` in your development copy.
Anyone who can open this page can see the synthetic total.

```tsx
import { readTotal, sampleRecord } from "../../sales/read-total.mjs";

export const dynamic = "force-dynamic";

export default async function SalesTotal() {
  return <main><h1>Saved sales report</h1><p>{await readTotal(sampleRecord)}</p></main>;
}
```

Follow [signed setup](../README.md#run-locally) with `node setup.mjs --check`
if needed. With both ports free, run `npm run dev` from the root. Open
[the saved total](http://127.0.0.1:4470/sales-total). Refresh to check again.

For your own calculation, use a fresh copy. Substitute your entry after
`--from`, replace the synthetic sample, and adapt `selectResult` and the
units it displays. Return only a validated field.

Replace `sampleRecord` before using private data. On every call, check the
signed-in viewer's access and return `{ key, input }` from the approved
record or `null` to deny access. Use a globally unique key per owner and
revision and the exact original bytes. Never take either from the URL.

## Save a report from your app

For a new report on one machine with persistent disk, use the
[`--init` command above](#show-the-saved-total-in-nextjs) in a fresh
starter. Stop before the terminal request. Review the generated files and
run `node --test sales/handlers.test.mjs` from the root. It uses a temporary
queue. Two owners request May. One gets 97,059 cents and the other stays
pending, even after a lost reply.

For a self-hosted app, generate the worker in its root with your reviewed
entry and `--name sales`. Keep `first-job-sales/` on persistent disk in the
app root, outside the Next bundle. Keep existing queues with their
original workers.
Copy [handlers.mts](handlers.mts) as `sales/handlers.ts`. Adapt `Snapshot`,
`inputFor` and `selectResult` to your calculation. Add this to `app/api/sales/route.ts`.

```ts
import { salesRoute } from "../../../sales/handlers";
import { loadSales } from "../../../data/sales";

export const runtime = "nodejs";
const handle = salesRoute(loadSales);
export const POST = handle;
export const GET = handle;
```

Supply `loadSales(request, id, action)` from your server. Authenticate and
check access every time, including the second read before returning a
result. For `"save"`, also check CSRF and explicit approval for this exact
snapshot. Return `null` to deny access or `{ owner, batches }` from your
immutable record. Use a stable server owner ID and a new ID for each
revision. Use 1–64 lowercase letters, digits or hyphens, starting with a
letter or digit. Keep request deadlines and quotas in your app.

Send an empty `POST /api/sales?id=may`. For 202 or a lost reply, GET the
same URL with the same session. Stop on 409 or 503 and check the original
record and queue. If pending and still approved, use `salesRecord(id, record)`
on the server for the key and exact input bytes. With no other worker
active, run `node first-job-sales/worker.mjs work-checked "$key"` in a
separate process with [those bytes on stdin](handlers.test.mjs). GET
again for the result.

## Keep May separate when a user switches organizations

Try `node --test sales/handlers.test.mjs` in the starter root after
[generating the worker](#save-a-report-from-your-app). The test uses
synthetic sessions and a temporary queue. The same buyer opens May in two
organizations. North returns 97,059 cents while South is pending.

For a new queue in a self-hosted WorkOS AuthKit app, keep
`sales/handlers.ts` and `first-job-sales/` at the project root, even with
a `src/app` layout. The handler’s type import resolves to the generated
`first-job-sales/route.d.mts`. In `src/app/api/sales/route.ts`, use this
instead of the single-owner example.

```ts
import { withAuth } from "@workos-inc/authkit-nextjs";
import { organizationSalesLookup, salesRoute } from "../../../../sales/handlers";
import { findApproved } from "../../../data/sales";

export const runtime = "nodejs";
const lookup = organizationSalesLookup(() => withAuth(), findApproved);
export const POST = salesRoute(lookup);
export const GET = POST;
```

Keep this endpoint under your [AuthKit middleware](https://github.com/workos/next-authkit-example/blob/fe32ebf9830735b53426b22d2d4d5cb19d0547ab/src/middleware.ts).
Supply `findApproved(request, { organizationId, userId, id }, action)` from
`src/data/sales.ts`. Check current membership and report permission on every lookup.
For `save`, also enforce your CSRF and approval checks. Return the immutable
row `{ organizationId, userId, id, batches }` from that scoped query or
`null` to deny. Let service errors propagate. Never take identity from the URL
or body. For pickup use `salesRecord(id, record)` with the non-null snapshot
returned by `lookup` for the authorized request. Keep old queues on their original lookup.

After a lost POST reply, check the original signed-in user and active
organization before sending `GET /api/sales?id=may`. The URL is the same
in both organizations. Never submit again to check. A session can stay
fixed during one request. On a switch, discard old responses and clear
the view before reading again.

A denied lookup returns 404. If the final lookup authorizes a different
organization, the handler returns 503 without totals.
