# Try the sales total before choosing a queue

The [Next.js page](../app/page.tsx) shows three batches. What does the full
month add up to? [buildReport](report.ts) uses the page’s own
[subtotal calculation](subtotal.mjs) for all 200 batches. The input is
[synthetic](sample.json). This is a small calculation you could keep inline.

Use Bash or Zsh in the starter root on a private development machine with
Node 24.24+ on 24.x and npm 11. Skip this if you’re looking for a lost CSV.
Check Recent exports in the original browser session.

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
