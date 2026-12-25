# Run a private Next.js job with Better Auth

Two people submit invoice `november`. One signs out while the worker is still running. Their open tab stops receiving updates, but they can sign back in and read their own result.

Use this in a **single-tenant**, self-hosted [Next.js app with Better Auth](https://better-auth.com/docs/integrations/next) and database-backed sessions. Keep the app and worker on one machine with private, persistent storage. For a shared workspace, check membership on every read and scope the owner to both the user and the workspace before accepting jobs.

## Run the check

Start in a fresh clone of this starter with Node 24.24+ on 24.x and npm 11. [Generate the invoice worker](../README.md#check-the-handoff-before-installing-nextjs) in `invoice/next/` first. Keep existing queues on their original versions. Review [the session check](better-auth.mts), [the test](better-auth.test.mjs) and [the dependencies](package-lock.json).

From the starter root, run

```sh
cd invoice/next/better-auth &&
npm ci --workspaces=false --ignore-scripts --omit=optional --no-audit --no-fund &&
node --test better-auth.test.mjs
```

This installs Better Auth 1.7.32 in this directory. The test uses [test users](https://better-auth.com/docs/plugins/test-utils) in an in-memory SQLite database and a temporary queue. It calls the route directly without starting Next.js. Two separate worker processes each pick up one invoice. Expect two passing tests in about five seconds.

- A missing or foreign POST origin gets 403. A signed-out request from the app gets 401.
- The second account loses the POST reply. Confirming the original amounts finds the saved request without creating another job.
- Signing out stops an open stream at the next check, even with session cookie caching enabled. A new session for the original user can read 250 cents. The second user gets 7 cents.

## Connect an existing app

Keep your existing Better Auth setup. Follow [the invoice route setup](../README.md#connect-the-route-to-a-signed-in-app) and [add the stream](../EVENTS.md#add-the-stream). Copy `better-auth.mts` to `better-auth.ts` beside `events.ts`. Change the import from `"../events.mts"` to `"./events"`.

Set `APP_ORIGIN` to the exact browser origin in your server configuration at build time and runtime. For example, use `https://app.example.com` or `http://127.0.0.1:3000` for local development. Omit the trailing slash. In `app/invoices/[[...id]]/route.ts`, use

```ts
import { auth } from "../../../auth";
import { betterAuthInvoice } from "../../../better-auth";

export const runtime = "nodejs";
const handle = betterAuthInvoice(
  process.env.APP_ORIGIN ?? "",
  params => auth.api.getSession(params),
);
export const GET = handle;
export const POST = handle;
```

Point `auth` at your server's existing instance. Keep the test helpers and the in-memory database out of your app. Leave the app’s normal session refresh, write protections and rate limits in place.

The adapter checks the configured origin before looking up a session. It requires a matching Origin on both POST paths. A same-origin GET can omit Origin. Each invoice read asks Better Auth for the [current database session](https://better-auth.com/docs/concepts/session-management) and skips session refresh. Only the verified user ID scopes the invoice. A stream has the cookies from the original request. Close it on account changes and [clear the page state](../EVENTS.md#update-the-page).

Use synthetic amounts here. For an actual invoice, [load the approved amounts on the server](../../README.md#connect-your-app) and verify the customer's access before every read. Serverless instances need a shared queue and a separate worker.
