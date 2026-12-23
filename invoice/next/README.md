# Return 202 from a Next.js invoice route

Two users submit `november`. One gets a total of 250 cents, the other 7. Each can close the tab and return to the same URL after the worker finishes.

Use a self-hosted Node app and a private, persistent disk on one machine. This example accepts **synthetic** amounts from the caller. For actual invoices, [load an authorized snapshot on the server](../README.md). Keep a simple sum inline in production.

## Check the handoff before installing Next.js

Use Node 24.24+ on 24.x and npm 11. From the starter root, generate a new worker in this example's directory. The command downloads the package from npm. Leave any existing `invoice-worker/` and its queue in place.

```sh
cd invoice/next &&
npx --workspaces=false --ignore-scripts --yes @primitivesystemsdev/first-worker@0.8.1 --init --example
```

Stay in `invoice/next/`. Inside the generated `invoice-worker/`, review `route.mjs`, `report.mts` and `first-job/job.json`. Then review [the adapter](adapter.mts) and [the check](check.mjs).

```sh
node --test check.mjs
```

Expect two 200 results, one with `{"count":3,"total":250}` and one with `{"count":1,"total":7}`. The check uses synthetic sessions and Web Requests. It starts each request and worker in a new process with a temporary queue. It leaves your own queue alone and starts no HTTP server.

## Connect the route to a signed-in app

In a separate trusted Next.js App Router project, add `/invoice-worker/` to the app’s `.gitignore`. Run the same `npx` command from the app root with no existing `invoice-worker/`. Copy [adapter.mts](adapter.mts) to `invoice.ts` in that root. Use an unused `/invoices` path with no base path or trailing slash. Add `app/invoices/[[...id]]/route.ts` so both the collection and individual IDs reach the same handler.

```ts
import { auth } from "../../../auth";
import { invoiceRoute } from "../../../invoice";

export const runtime = "nodejs";
const handle = invoiceRoute(async () => (await auth())?.user?.id);
export const POST = handle;
export const GET = handle;
```

This route ran in a production build of Next.js 16.5.2 with Turbopack and synthetic sessions. Replace `auth()` with your server's verified session lookup. The callback must return a stable ID unique to the user and tenant, or nothing when signed out. Never take the owner from a header, URL or body. Keep your app's write protections and rate limits. Adjust the imports for `src/app`.

Start Next from the app root. Keep the generated folder on disk outside the server bundle. The adapter loads it at runtime. Use the same machine and directory across restarts. Serverless functions with instance-local storage need a shared queue and a separate worker.

1. In a signed-in session, POST `{"id":"november","cents":[50,75,125]}` as `application/json` to `/invoices`. A 202 returns `Location: /invoices/november`.
2. GET that URL with the same session. Expect 202 pending. In another terminal at the app root, run `node invoice-worker/first-job/worker.mjs work-next` once on this fresh queue. It takes the oldest pending request.
3. GET the URL again. Expect 200 and `{"status":"succeeded","result":{"count":3,"total":250}}`. For continuous pickup on macOS or Linux, use `serve` in place of `work-next`.

If the POST reply disappears or returns 503, retry the same ID and amounts in order as the same user. A confirmed replay still returns 202. Only poll after confirmation. A 409 means the saved request differs. A GET returning 503 can mean missing, inaccessible or unreadable. Keep the ID for retries. Use a fresh ID only for a new request.
