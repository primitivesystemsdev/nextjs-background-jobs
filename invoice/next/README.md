# Return 202 from a Next.js invoice route

Two users submit `november`. One gets a total of 250 cents, the other 7. When the second user loses the POST reply, they can check the save without submitting again. If the tab stays open, [show when the invoice is ready](EVENTS.md) with server-sent events.

Use a self-hosted Node app and a private, persistent disk on one machine. This example accepts **synthetic** amounts from the caller. For actual invoices, [load an authorized snapshot on the server](../README.md). Keep a simple sum inline in production.

## Check the handoff before installing Next.js

Use Node 24.24+ on 24.x and npm 11. From the starter root, generate a new worker in this example's directory. The command downloads the package from npm. Start with no `invoice-worker/` directory here. Keep existing invoices on their original route, client, worker and queue.

```sh
cd invoice/next &&
npx --workspaces=false --ignore-scripts --yes @primitivesystemsdev/first-worker@0.25.0 --init --example
```

Stay in `invoice/next/`. Inside the generated `invoice-worker/`, review `route.mjs`, `report.mts` and `first-job/job.json`. Then review [the adapter](adapter.mts), [the browser helper](confirm.mts) and [the test](check.mjs).

```sh
node --test check.mjs
```

Expect two 200 results, one with `{"count":3,"total":250}` and one with `{"count":1,"total":7}`. The check uses synthetic sessions and Web Requests. It starts each request and worker in a new process with a temporary queue. It leaves your own queue alone and starts no HTTP server.

## Connect the route to a signed-in app

Already using Better Auth? [Check the session on every invoice read](better-auth/README.md), including after sign-out.

In a separate trusted Next.js App Router project, add `/invoice-worker/` to the app’s `.gitignore`. Run the same `npx` command from the app root with no existing `invoice-worker/`. Copy [adapter.mts](adapter.mts) to `invoice.ts` in that root. Use an unused `/invoices` path with no base path or trailing slash. Add `app/invoices/[[...id]]/route.ts` so the handler receives `POST /invoices`, `POST /invoices/requests/confirm` and `GET /invoices/:id`. A single `[id]` segment misses the confirmation path.

```ts
import { auth } from "../../../auth";
import { invoiceRoute } from "../../../invoice";

export const runtime = "nodejs";
const handle = invoiceRoute(async () => (await auth())?.user?.id);
export const POST = handle;
export const GET = handle;
```

Replace `auth()` with your server's verified session lookup. The callback must return a stable ID unique to the user and tenant, or nothing when signed out. Never take the owner from a header, URL or body. Keep your app's write protections and rate-limit all three paths. Adjust the imports for `src/app`.

Start Next from the app root. Keep the generated folder on disk outside the server bundle. The adapter loads it at runtime. Use the same machine and directory across restarts. Serverless functions with instance-local storage need a shared queue and a separate worker.

1. In a signed-in session, POST `{"id":"november","cents":[50,75,125]}` as `application/json` to `/invoices`. A 202 returns `Location: /invoices/november`. If that reply is lost, [confirm the save](#recover-a-lost-post-reply) before continuing. Stop on 409.
2. GET that URL with the same session. Expect 202 pending. In another terminal at the app root, run `node invoice-worker/first-job/worker.mjs work-next` once on this fresh queue. It takes the oldest pending request. Run it only if that work is approved.
3. GET the URL again. Expect 200 and `{"status":"succeeded","result":{"count":3,"total":250}}`. For continuous pickup on macOS or Linux, use `serve` in place of `work-next`.

## Recover a lost POST reply

After a timeout or `503 save_unknown`, check the original queue and session. GET alone can return an earlier invoice with that ID. Copy [confirm.mts](confirm.mts) to `confirm.ts`. Call it from a client event handler with the original ID and amounts in order. For the second user in the test, that’s seven cents.

```ts
import { confirmInvoice } from "./confirm";

export async function checkNovember() {
  const check = await confirmInvoice({ id: "november", cents: [7] });
  if ("statusUrl" in check) return check.statusUrl;
  throw new Error("Invoice " + check.status);
}
```

The helper makes one same-origin POST to `/invoices/requests/confirm`. It waits up to ten seconds for the whole reply, including the JSON body. A timeout returns `unknown`. It never retries, submits work or fetches a total. The URL alone does not identify a user. Keep the original body and any returned URL scoped to the signed-in account.

- **pending or succeeded** means the server confirmed a match with HTTP 200. GET the returned URL as the same user. On account changes, stop polling and discard pending replies and results.
- **conflict** means HTTP 409. The amounts, order or job definition differ. Stop. Don’t poll or retry.
- **unknown** means no confirmation. The job could still be saving, belong to another user or be unreadable. Recheck later. Repeat the original POST only on the original queue with the same owner, ID and ordered amounts if still approved. A repeat can create work.

The older 0.8.1 route lacks confirmation and can return 404 even for saved work. Updating the CLI leaves generated files unchanged. Never replace the route alone.
