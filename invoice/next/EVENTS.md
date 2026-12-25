# Show when a Next.js invoice is ready

A customer stays on the page after submitting an invoice. Open one short [server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html) stream. The browser gets a hint and can fetch the total through the same signed-in GET. Closing the tab leaves the worker alone.

Use this with the [self-hosted App Router example](README.md). It needs one Node.js server and a separate worker on the same persistent disk. For an occasional check or a proxy that buffers responses, keep the normal GET.

## Try it locally

[Generate the worker](README.md#check-the-handoff-before-installing-nextjs) first. Review [the route](events.mts) and [its test](events.test.mjs), then [the browser helper](watch.mts) and [its test](watch.test.mjs). From `invoice/next/`, run

```sh
node --test events.test.mjs watch.test.mjs
```

The server test uses a temporary queue and a separate worker process. Two users submit `november`. Switching owners ends the stream. Only the user who submitted the three amounts can read the 250-cent total. The browser test uses a stand-in for EventSource.

## Add the stream

Keep `invoice.ts` and your [signed-in route](README.md#connect-the-route-to-a-signed-in-app). Copy `events.mts` to `events.ts` beside `invoice.ts` and change its first import from `"./adapter.mts"` to `"./invoice"`. Use this handler in `app/invoices/[[...id]]/route.ts`.

```ts
import { auth } from "../../../auth";
import { invoiceEvents } from "../../../events";

export const runtime = "nodejs";
const handle = invoiceEvents(async () => (await auth())?.user?.id);
export const POST = handle;
export const GET = handle;
```

The server calls your session lookup on each read. Use a stable owner unique to the user and tenant. A cached lookup or the original request's cookies can miss a sign-out in another tab. If you need immediate revocation, check live session state. [Try the Better Auth sign-out test](better-auth/README.md). Keep your app’s write protections, limit concurrent streams per user and [check proxy buffering](https://nextjs.org/docs/app/guides/self-hosting#streaming-and-suspense).

## Update the page

Copy `watch.mts` to `watch.ts` next to this Client Component. Pass the status URL from a successful submission or a [confirmed save](README.md#recover-a-lost-post-reply). Never build the URL from a guessed ID.

```tsx
"use client";

import { useEffect, useState } from "react";
import { watchInvoice } from "./watch";

export function InvoiceNotice({ statusUrl, check }: {
  statusUrl: string;
  check: () => void;
}) {
  const [state, setState] = useState<"pending" | "ready" | "stop">("pending");
  useEffect(() => watchInvoice(statusUrl, setState), [statusUrl]);

  return <>
    <p role="status">{state === "ready" ? "Your invoice is ready." :
      state === "pending" ? "Waiting for your invoice." : "Check for an update."}</p>
    <button type="button" onClick={check}>
      {state === "ready" ? "View invoice" : "Check status"}
    </button>
  </>;
}
```

Have `check` call your existing signed-in GET for this invoice with caching disabled. Show the result only for a valid 200 reply in the original session. Keep 202 pending. Remount the component for each new request or account, and cancel outstanding reads and discard old results on sign-out or account change.

With the worker stopped, submit the synthetic invoice. The stream sends `pending`. Within 15 seconds, [run the worker](README.md#connect-the-route-to-a-signed-in-app). Expect `ready` on the next check, then **View invoice** to read the total. You can also leave the worker stopped until the stream ends. Finish the job later and use **Check status**.

The [route](https://nextjs.org/docs/app/api-reference/file-conventions/route#streaming) reads the queue about every two seconds for at most 15 seconds per connection. The stream carries only `pending`, `ready` or `stop`. A failed check or a timeout ends the watch. The client closes on error to prevent automatic retries and gives up after 20 seconds. A stopped watch says nothing about whether the job finished. Never resubmit because the stream closed.
