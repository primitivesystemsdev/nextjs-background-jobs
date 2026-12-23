---
name: first-nextjs-export
license: MIT
description: Implement a first Next.js background job for a private CSV export that must finish after the tab closes. Use for an App Router request that times out, a lost submission reply, or an owner-only download after restart.
---

# Move one private export out of a request

Primitive Systems maintains this guide and sells hosted execution. The design works with a local worker or an existing queue. It requires no service account. Keep the developer's current runtime when it meets the need.

## Decide what needs to outlive the route

Trace one export from the authenticated request to the first downloaded byte. Identify where time goes and whether the result must survive a disconnect or deploy.

- A slow query calls for a query plan or a database export. Stream a bounded response if the user can stay connected and the platform deadline permits it.
- For small follow-up tasks such as logging, Next.js [after](https://nextjs.org/docs/app/api-reference/functions/after) runs within the route’s duration limit. For CPU contention alone, consider a worker thread. The thread ends with the process.
- For later retrieval, choose durable storage plus an existing queue or a supervised worker that can pick up unfinished rows. A serverless route needs a way to resume work beyond its invocation. Use a networked worker if it must read live data.

## Map the change to the application

In the Next.js starter, the POST handler in `app/api/exports/route.ts` records intent, `worker.mjs` schedules a queued row, `jobs/report.ts` builds the CSV and `app/page.tsx` checks status separately from download. For another app, identify the corresponding files before proposing edits. The starter uses a synthetic cookie and fixed input. Keep the app's real authentication in place.

1. Create one stable ID per user action before the first POST. In the authenticated handler, bind that ID to the owner. Store immutable input or snapshot reference, target and job version before dispatch. Enforce uniqueness. A retry with changed input must conflict. Return 202 with an application status URL after durable acceptance.
2. Extract the computation into a function of bounded input. Keep credentials out of job data. In the worker, publish the result only if the request is still pending. Use a destination-side unique key for external writes. A crash can repeat the computation.
3. On an ambiguous reply, check for a saved run first. Reuse the same key and input only if the runner still deduplicates them and a first launch now would be acceptable. Otherwise leave the request unresolved. A later rejection cannot settle an earlier unknown attempt.
4. Authenticate every status and download request. Scope the lookup to the current owner. Serve a file only after success and verification of the returned file ID, expected type, length, digest and retention. A missing file needs an explicit recovery decision.

## Prove the handoff

Start with synthetic data. With the worker stopped, confirm that the request stays pending until pickup. In a separate test, drop the acknowledgement after acceptance, restart the app and retry the same request within the deduplication window. Check one stored result, deny a second session and reject corrupted bytes. Count committed writes independently of matching file hashes.

The [starter walkthrough](https://github.com/primitivesystemsdev/nextjs-background-jobs#try-the-worker-offline) separates a dependency-free worker exercise from the full App Router test. Leave installation, network access and paid execution to a separate decision. Report which steps were observed and which remain untested.
