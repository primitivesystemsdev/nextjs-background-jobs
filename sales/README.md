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
