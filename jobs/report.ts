import { defineJob } from "@primitivesystems/sdk";
import { z } from "zod";

export default defineJob({
  name: "report",
  input: z.object({
    accountId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    retryAfterWrite: z.boolean().optional(),
  }),
  maxAttempts: 3,
  timeoutSeconds: 120,
  async run(input, ctx) {
    ctx.log("Starting report");
    async function* buildCsv() {
      yield "account_id,month,batch,subtotal_cents\n";
      for (let i = 1; i <= 200; i++) {
        ctx.signal.throwIfAborted();
        if (i % 50 === 0)
          await ctx.progress(Math.floor(i * 0.45), "Reading rows");
        yield (
          [input.accountId, input.month, i, ((i * 47 + 13) % 997) + 1].join(
            ",",
          ) + "\n"
        );
      }
    }
    const file = await ctx.artifacts.put("report.csv", buildCsv(), "text/csv");
    if (input.retryAfterWrite) {
      // The same logical run can have multiple attempts. Only one matching
      // file receipt is committed. Never vary its bytes or name by attempt.
      const receipt = await ctx.artifacts.commit(file.id);
      if (ctx.attempt === 1) process.exit(42);
      ctx.log(
        receipt.committed ? "Committed report" : "Reused the existing receipt",
      );
      await ctx.progress(100, "Report ready");
      return { artifactId: file.id, receipt: receipt.id };
    }
    await ctx.progress(100, "Report ready");
    return { artifactId: file.id };
  },
});
