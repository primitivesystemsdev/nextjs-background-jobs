import { subtotalCents } from "./subtotal.mjs";

export function buildReport({ batches }: { batches: number }) {
  if (!Number.isInteger(batches) || batches < 1 || batches > 200) {
    throw new Error("Use 1 to 200 whole batches.");
  }
  let totalCents = 0;
  for (let batch = 1; batch <= batches; batch++) {
    totalCents += subtotalCents(batch);
  }
  return { totalCents };
}
